#![no_std]

pub mod storage;
pub mod types;

use soroban_sdk::{contract, contractimpl, token, Address, Env, Vec};

pub use types::{
    AjoError, Circle, CircleCreated, Contributed, DataKey, MemberJoined, MemberLeft, MemberState,
    RoundInfo, RoundSettled, StakeWithdrawn, Status, MAX_MEMBERS,
};

#[contract]
pub struct AjoContract;

/// Compute `(round_start, round_end, grace_end)` for `round` using checked arithmetic.
fn round_bounds(circle: &Circle, round: u32) -> Result<(u64, u64, u64), AjoError> {
    let round_u64 = u64::from(round);
    let next_round_u64 = round_u64
        .checked_add(1)
        .ok_or(AjoError::ArithmeticOverflow)?;

    let start_offset = round_u64
        .checked_mul(circle.period_secs)
        .ok_or(AjoError::ArithmeticOverflow)?;
    let round_start = circle
        .start_time
        .checked_add(start_offset)
        .ok_or(AjoError::ArithmeticOverflow)?;

    let end_offset = next_round_u64
        .checked_mul(circle.period_secs)
        .ok_or(AjoError::ArithmeticOverflow)?;
    let round_end = circle
        .start_time
        .checked_add(end_offset)
        .ok_or(AjoError::ArithmeticOverflow)?;

    let grace_end = round_end
        .checked_add(circle.grace_secs)
        .ok_or(AjoError::ArithmeticOverflow)?;

    Ok((round_start, round_end, grace_end))
}

/// Count non-recipient members who have paid in `round`.
fn count_non_recipient_paid(env: &Env, circle_id: u64, circle: &Circle, round: u32) -> Result<u32, AjoError> {
    let mut paid_count: u32 = 0;
    for i in 0..circle.members.len() {
        if i == round {
            continue;
        }
        if let Some(member) = circle.members.get(i) {
            if storage::has_paid(env, circle_id, round, &member) {
                paid_count = paid_count
                    .checked_add(1)
                    .ok_or(AjoError::ArithmeticOverflow)?;
            }
        }
    }
    Ok(paid_count)
}

#[contractimpl]
impl AjoContract {
    /// Create a new rotating savings circle in `Open` status.
    /// Does not auto-join the creator.
    #[allow(clippy::too_many_arguments)]
    pub fn create_circle(
        env: Env,
        creator: Address,
        token: Address,
        max_members: u32,
        contribution: i128,
        stake: i128,
        period_secs: u64,
        grace_secs: u64,
    ) -> Result<u64, AjoError> {
        creator.require_auth();

        if max_members < 2 {
            return Err(AjoError::InvalidMaxMembers);
        }
        if max_members > MAX_MEMBERS {
            return Err(AjoError::TooManyMembers);
        }
        if contribution <= 0 {
            return Err(AjoError::InvalidContribution);
        }
        if period_secs == 0 {
            return Err(AjoError::InvalidPeriod);
        }

        // Exact full collateral guarantee: since a member does not contribute in
        // their own payout round, `contribution * (max_members - 1)` is the exact
        // maximum a member can ever owe across the entire circle.
        let max_owed_rounds = i128::from(max_members - 1);
        let min_stake = contribution
            .checked_mul(max_owed_rounds)
            .ok_or(AjoError::ArithmeticOverflow)?;
        if stake < min_stake {
            return Err(AjoError::InsufficientStake);
        }

        let circle_id = storage::next_circle_id(&env)?;
        let circle = Circle {
            creator: creator.clone(),
            token: token.clone(),
            max_members,
            contribution,
            stake,
            period_secs,
            grace_secs,
            status: Status::Open,
            members: Vec::new(&env),
            start_time: 0,
            current_round: 0,
        };

        storage::set_circle(&env, circle_id, &circle);

        CircleCreated {
            circle_id,
            creator,
            token,
            max_members,
            contribution,
            stake,
            period_secs,
            grace_secs,
        }
        .publish(&env);

        Ok(circle_id)
    }

    /// Join an open circle by locking the required collateral stake.
    /// Activates the circle and records `start_time` when the final slot is filled.
    pub fn join(env: Env, circle_id: u64, member: Address) -> Result<(), AjoError> {
        member.require_auth();

        let mut circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;

        if circle.status == Status::Completed {
            return Err(AjoError::CircleNotOpen);
        }
        if storage::get_member(&env, circle_id, &member).is_some() {
            return Err(AjoError::AlreadyMember);
        }
        if circle.members.len() >= circle.max_members {
            return Err(AjoError::CircleFull);
        }
        if circle.status != Status::Open {
            return Err(AjoError::CircleNotOpen);
        }

        // Update state before external token transfer (Soroban rolls back all
        // storage mutations atomically if the transfer traps).
        circle.members.push_back(member.clone());
        let member_count = circle.members.len();
        let activated = member_count == circle.max_members;
        if activated {
            circle.status = Status::Active;
            circle.start_time = env.ledger().timestamp();
        }

        let member_state = MemberState {
            stake_left: circle.stake,
            missed: 0,
            stake_withdrawn: false,
        };
        storage::set_member(&env, circle_id, &member, &member_state);
        storage::set_circle(&env, circle_id, &circle);

        let token_client = token::Client::new(&env, &circle.token);
        token_client.transfer(&member, env.current_contract_address(), &circle.stake);

        MemberJoined {
            circle_id,
            member,
            member_count,
            activated,
            start_time: circle.start_time,
        }
        .publish(&env);

        Ok(())
    }

    /// Leave an open circle and receive a full refund of the locked stake.
    /// Not allowed once the circle is `Active` or `Completed`.
    pub fn leave(env: Env, circle_id: u64, member: Address) -> Result<(), AjoError> {
        member.require_auth();

        let mut circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;

        if circle.status != Status::Open {
            return Err(AjoError::CircleNotOpen);
        }

        let member_state =
            storage::get_member(&env, circle_id, &member).ok_or(AjoError::NotMember)?;

        let mut member_idx: Option<u32> = None;
        for i in 0..circle.members.len() {
            if circle.members.get(i) == Some(member.clone()) {
                member_idx = Some(i);
                break;
            }
        }
        let idx = member_idx.ok_or(AjoError::NotMember)?;

        // Update state before refunding stake.
        circle.members.remove(idx);
        let refund = member_state.stake_left;
        let member_count = circle.members.len();
        storage::remove_member(&env, circle_id, &member);
        storage::set_circle(&env, circle_id, &circle);

        let token_client = token::Client::new(&env, &circle.token);
        token_client.transfer(&env.current_contract_address(), &member, &refund);

        MemberLeft {
            circle_id,
            member,
            stake_refunded: refund,
            member_count,
        }
        .publish(&env);

        Ok(())
    }

    /// Pay the current round's contribution for a non-recipient member.
    /// Rejects the current round's recipient, double payments, and late payments.
    pub fn contribute(env: Env, circle_id: u64, member: Address) -> Result<(), AjoError> {
        member.require_auth();

        let circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;
        if circle.status != Status::Active {
            return Err(AjoError::CircleNotActive);
        }
        if storage::get_member(&env, circle_id, &member).is_none() {
            return Err(AjoError::NotMember);
        }

        let round = circle.current_round;
        let recipient = circle
            .members
            .get(round)
            .ok_or(AjoError::CircleNotActive)?;
        if member == recipient {
            return Err(AjoError::RecipientDoesNotPay);
        }

        if storage::has_paid(&env, circle_id, round, &member) {
            return Err(AjoError::AlreadyPaid);
        }

        let (_, _, grace_end) = round_bounds(&circle, round)?;
        if env.ledger().timestamp() >= grace_end {
            return Err(AjoError::ContributionWindowClosed);
        }

        // Mark paid before external token transfer.
        storage::set_paid(&env, circle_id, round, &member);

        let token_client = token::Client::new(&env, &circle.token);
        token_client.transfer(&member, env.current_contract_address(), &circle.contribution);

        Contributed {
            circle_id,
            round,
            member,
            amount: circle.contribution,
        }
        .publish(&env);

        Ok(())
    }

    /// Permissionlessly settle the current round once either all non-recipient
    /// members have paid or the grace window has elapsed (`now >= round_end + grace`).
    /// Non-payers (excluding the recipient) have their contribution deducted from
    /// their collateral stake, and the recipient receives `contribution * (N - 1)`.
    pub fn settle_round(env: Env, circle_id: u64) -> Result<(), AjoError> {
        let mut circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;
        if circle.status != Status::Active {
            return Err(AjoError::CircleNotActive);
        }

        let round = circle.current_round;
        let member_count = circle.members.len();
        let recipient = circle
            .members
            .get(round)
            .ok_or(AjoError::CircleNotActive)?;
        let required_payers = member_count
            .checked_sub(1)
            .ok_or(AjoError::ArithmeticOverflow)?;

        let (_, _, grace_end) = round_bounds(&circle, round)?;
        let paid_count = count_non_recipient_paid(&env, circle_id, &circle, round)?;
        let all_paid = paid_count == required_payers;
        let grace_elapsed = env.ledger().timestamp() >= grace_end;

        if !all_paid && !grace_elapsed {
            return Err(AjoError::RoundNotSettleable);
        }

        let pot = circle
            .contribution
            .checked_mul(i128::from(required_payers))
            .ok_or(AjoError::ArithmeticOverflow)?;

        // Cover every non-recipient who did not pay from their locked stake.
        let mut covered_from_stake: u32 = 0;
        for i in 0..member_count {
            if i == round {
                continue;
            }
            let member = circle.members.get(i).ok_or(AjoError::NotMember)?;
            if !storage::has_paid(&env, circle_id, round, &member) {
                let mut state =
                    storage::get_member(&env, circle_id, &member).ok_or(AjoError::NotMember)?;
                let new_stake = state
                    .stake_left
                    .checked_sub(circle.contribution)
                    .ok_or(AjoError::StakeUnderflow)?;
                if new_stake < 0 {
                    return Err(AjoError::StakeUnderflow);
                }
                state.stake_left = new_stake;
                state.missed = state
                    .missed
                    .checked_add(1)
                    .ok_or(AjoError::ArithmeticOverflow)?;
                storage::set_member(&env, circle_id, &member, &state);
                covered_from_stake = covered_from_stake
                    .checked_add(1)
                    .ok_or(AjoError::ArithmeticOverflow)?;
            }
        }

        // Advance round and transition to Completed after the final round before transfer.
        let next_round = round.checked_add(1).ok_or(AjoError::ArithmeticOverflow)?;
        circle.current_round = next_round;
        if next_round >= member_count {
            circle.status = Status::Completed;
        }
        storage::set_circle(&env, circle_id, &circle);

        let token_client = token::Client::new(&env, &circle.token);
        token_client.transfer(&env.current_contract_address(), &recipient, &pot);

        RoundSettled {
            circle_id,
            round,
            recipient,
            pot,
            covered_from_stake,
        }
        .publish(&env);

        Ok(())
    }

    /// Withdraw remaining collateral stake once the circle is `Completed`.
    /// Can be called at most once per member.
    pub fn withdraw_stake(env: Env, circle_id: u64, member: Address) -> Result<i128, AjoError> {
        member.require_auth();

        let circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;
        if circle.status != Status::Completed {
            return Err(AjoError::CircleNotCompleted);
        }

        let mut state =
            storage::get_member(&env, circle_id, &member).ok_or(AjoError::NotMember)?;
        if state.stake_withdrawn {
            return Err(AjoError::StakeAlreadyWithdrawn);
        }

        let amount = state.stake_left;
        if amount < 0 {
            return Err(AjoError::StakeUnderflow);
        }

        // Update state before external token transfer.
        state.stake_left = 0;
        state.stake_withdrawn = true;
        storage::set_member(&env, circle_id, &member, &state);

        if amount > 0 {
            let token_client = token::Client::new(&env, &circle.token);
            token_client.transfer(&env.current_contract_address(), &member, &amount);
        }

        StakeWithdrawn {
            circle_id,
            member,
            amount,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Permissionlessly extend persistent TTL for the circle, every member entry,
    /// active-round payment flags, and the contract instance.
    pub fn extend_ttl(env: Env, circle_id: u64) -> Result<(), AjoError> {
        let circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;
        storage::extend_circle_ttl(&env, circle_id, &circle);
        Ok(())
    }

    /// Return the stored state of a circle.
    pub fn get_circle(env: Env, circle_id: u64) -> Result<Circle, AjoError> {
        storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)
    }

    /// Return a member's collateral and default state within a circle.
    pub fn get_member(
        env: Env,
        circle_id: u64,
        member: Address,
    ) -> Result<MemberState, AjoError> {
        if storage::get_circle(&env, circle_id).is_none() {
            return Err(AjoError::CircleNotFound);
        }
        storage::get_member(&env, circle_id, &member).ok_or(AjoError::NotMember)
    }

    /// Return whether `member` has paid their contribution for `round` of `circle_id`.
    pub fn has_paid(env: Env, circle_id: u64, round: u32, member: Address) -> bool {
        storage::has_paid(&env, circle_id, round, &member)
    }

    /// Return summary information for the active round of a circle.
    pub fn get_round_info(env: Env, circle_id: u64) -> Result<RoundInfo, AjoError> {
        let circle = storage::get_circle(&env, circle_id).ok_or(AjoError::CircleNotFound)?;
        if circle.status != Status::Active {
            return Err(AjoError::CircleNotActive);
        }

        let round = circle.current_round;
        let recipient = circle
            .members
            .get(round)
            .ok_or(AjoError::CircleNotActive)?;
        let (start_time, end_time, grace_end) = round_bounds(&circle, round)?;
        let paid_count = count_non_recipient_paid(&env, circle_id, &circle, round)?;
        let required_payers = circle
            .members
            .len()
            .checked_sub(1)
            .ok_or(AjoError::ArithmeticOverflow)?;
        let can_settle = paid_count == required_payers || env.ledger().timestamp() >= grace_end;

        Ok(RoundInfo {
            round,
            recipient,
            start_time,
            end_time,
            paid_count,
            can_settle,
        })
    }
}

#[cfg(test)]
mod test;

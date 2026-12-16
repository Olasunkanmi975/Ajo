#![no_std]

pub mod storage;
pub mod types;

use soroban_sdk::{contract, contractimpl, token, Address, Env, Vec};

pub use types::{
    AjoError, Circle, CircleCreated, DataKey, MemberJoined, MemberLeft, MemberState, RoundInfo,
    Status,
};

#[contract]
pub struct AjoContract;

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
        if contribution <= 0 {
            return Err(AjoError::InvalidContribution);
        }
        if period_secs == 0 {
            return Err(AjoError::InvalidPeriod);
        }

        // Full collateral guarantee: every member locks enough stake to cover
        // every future round after receiving their own payout.
        let future_rounds = i128::from(max_members - 1);
        let min_stake = contribution
            .checked_mul(future_rounds)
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
}

#[cfg(test)]
mod test;

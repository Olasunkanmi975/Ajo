#![cfg(test)]

use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Events, Ledger,
    },
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Event, IntoVal, TryFromVal, Val, Vec,
};

use crate::{
    storage, AjoContract, AjoContractClient, AjoError, Circle, CircleCreated, Contributed, DataKey,
    MemberJoined, MemberLeft, MemberState, RoundInfo, RoundSettled, StakeWithdrawn, Status,
    MAX_MEMBERS,
};

struct TestFixture<'a> {
    env: Env,
    contract_id: Address,
    client: AjoContractClient<'a>,
    token_id: Address,
    token: TokenClient<'a>,
    token_admin: StellarAssetClient<'a>,
}

fn setup() -> TestFixture<'static> {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(AjoContract, ());
    let client = AjoContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(admin);
    let token_id = token_contract.address();
    let token = TokenClient::new(&env, &token_id);
    let token_admin = StellarAssetClient::new(&env, &token_id);

    TestFixture {
        env,
        contract_id,
        client,
        token_id,
        token,
        token_admin,
    }
}

fn mint_member(f: &TestFixture, amount: i128) -> Address {
    let addr = Address::generate(&f.env);
    if amount > 0 {
        f.token_admin.mint(&addr, &amount);
    }
    addr
}

/// Assert Invariant 2: the contract token balance for a single-circle fixture equals
/// the sum of every member's remaining `stake_left` plus contributions currently held
/// for the active round (paid by non-recipients).
fn assert_circle_balance_invariant(f: &TestFixture, circle_id: u64) {
    let circle = f.client.get_circle(&circle_id);
    let mut expected: i128 = 0;

    for i in 0..circle.members.len() {
        let member = circle.members.get(i).unwrap();
        let state = f.client.get_member(&circle_id, &member);
        assert!(state.stake_left >= 0);
        expected += state.stake_left;

        if circle.status == Status::Active
            && i != circle.current_round
            && f.client.has_paid(&circle_id, &circle.current_round, &member)
        {
            expected += circle.contribution;
        }
    }

    assert!(expected >= 0);
    assert_eq!(f.token.balance(&f.contract_id), expected);
}

#[test]
fn contract_types_roundtrip_via_scval() {
    let env = Env::default();
    let creator = Address::generate(&env);
    let token = Address::generate(&env);
    let member = Address::generate(&env);

    let mut members = Vec::new(&env);
    members.push_back(member.clone());

    let circle = Circle {
        creator,
        token,
        max_members: 4,
        contribution: 10_000_000,
        stake: 30_000_000,
        period_secs: 86_400,
        grace_secs: 3_600,
        status: Status::Open,
        members,
        start_time: 0,
        current_round: 0,
    };

    let circle_val: Val = circle.clone().into_val(&env);
    assert_eq!(Circle::try_from_val(&env, &circle_val).unwrap(), circle);

    let member_state = MemberState {
        stake_left: 30_000_000,
        missed: 0,
        stake_withdrawn: false,
    };
    let member_val: Val = member_state.clone().into_val(&env);
    assert_eq!(
        MemberState::try_from_val(&env, &member_val).unwrap(),
        member_state
    );

    let round_info = RoundInfo {
        round: 0,
        recipient: member.clone(),
        start_time: 1_000,
        end_time: 87_400,
        paid_count: 1,
        can_settle: false,
    };
    let round_val: Val = round_info.clone().into_val(&env);
    assert_eq!(
        RoundInfo::try_from_val(&env, &round_val).unwrap(),
        round_info
    );

    let keys = [
        DataKey::NextId,
        DataKey::Circle(1),
        DataKey::Member(1, member.clone()),
        DataKey::Paid(1, 0, member),
    ];
    for key in keys {
        let key_val: Val = key.clone().into_val(&env);
        assert_eq!(DataKey::try_from_val(&env, &key_val).unwrap(), key);
    }
}

#[test]
fn create_circle_succeeds_and_does_not_auto_join_creator() {
    let f = setup();
    let creator = Address::generate(&f.env);

    let id1 = f.client.create_circle(
        &creator,
        &f.token_id,
        &4,
        &10_000_000,
        &30_000_000,
        &86_400,
        &3_600,
    );
    assert_eq!(id1, 1);

    // Exact CircleCreated event emitted by the create_circle invocation.
    let expected_event = CircleCreated {
        circle_id: id1,
        creator: creator.clone(),
        token: f.token_id.clone(),
        max_members: 4,
        contribution: 10_000_000,
        stake: 30_000_000,
        period_secs: 86_400,
        grace_secs: 3_600,
    };
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.contract_id)
            .events(),
        &[expected_event.to_xdr(&f.env, &f.contract_id)]
    );

    let circle = f.client.get_circle(&id1);
    assert_eq!(circle.creator, creator);
    assert_eq!(circle.token, f.token_id);
    assert_eq!(circle.max_members, 4);
    assert_eq!(circle.contribution, 10_000_000);
    assert_eq!(circle.stake, 30_000_000);
    assert_eq!(circle.period_secs, 86_400);
    assert_eq!(circle.grace_secs, 3_600);
    assert_eq!(circle.status, Status::Open);
    assert_eq!(circle.members.len(), 0);
    assert_eq!(circle.start_time, 0);
    assert_eq!(circle.current_round, 0);

    // Creator is not auto-joined.
    assert_eq!(
        f.client.try_get_member(&id1, &creator),
        Err(Ok(AjoError::NotMember))
    );
    assert!(!f.client.has_paid(&id1, &0, &creator));
    assert_eq!(f.token.balance(&f.contract_id), 0);

    // Second circle gets monotonic ID 2; stake above minimum is also accepted.
    let id2 = f.client.create_circle(
        &creator,
        &f.token_id,
        &3,
        &5_000_000,
        &15_000_000,
        &3_600,
        &0,
    );
    assert_eq!(id2, 2);
}

#[test]
fn create_circle_rejects_invalid_max_members() {
    let f = setup();
    let creator = Address::generate(&f.env);

    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &0,
            &10_000_000,
            &10_000_000,
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::InvalidMaxMembers))
    );

    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &1,
            &10_000_000,
            &10_000_000,
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::InvalidMaxMembers))
    );
}

#[test]
fn create_circle_rejects_too_many_members_and_accepts_max_members() {
    let f = setup();
    let creator = Address::generate(&f.env);

    let too_many = MAX_MEMBERS + 1;
    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &too_many,
            &1_000_000,
            &(i128::from(too_many - 1) * 1_000_000),
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::TooManyMembers))
    );

    // Exact MAX_MEMBERS boundary succeeds.
    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &MAX_MEMBERS,
        &1_000_000,
        &(i128::from(MAX_MEMBERS - 1) * 1_000_000),
        &86_400,
        &3_600,
    );
    assert_eq!(f.client.get_circle(&id).max_members, MAX_MEMBERS);
}

#[test]
fn create_circle_rejects_invalid_contribution() {
    let f = setup();
    let creator = Address::generate(&f.env);

    assert_eq!(
        f.client
            .try_create_circle(&creator, &f.token_id, &4, &0, &30_000_000, &86_400, &3_600),
        Err(Ok(AjoError::InvalidContribution))
    );

    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &4,
            &-100,
            &30_000_000,
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::InvalidContribution))
    );
}

#[test]
fn create_circle_rejects_invalid_period() {
    let f = setup();
    let creator = Address::generate(&f.env);

    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &4,
            &10_000_000,
            &30_000_000,
            &0,
            &3_600,
        ),
        Err(Ok(AjoError::InvalidPeriod))
    );
}

#[test]
fn create_circle_rejects_stake_below_minimum() {
    let f = setup();
    let creator = Address::generate(&f.env);

    // 4 members, contribution 10_000_000 => minimum stake is 30_000_000.
    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &4,
            &10_000_000,
            &29_999_999,
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::InsufficientStake))
    );

    assert_eq!(
        f.client
            .try_create_circle(&creator, &f.token_id, &4, &10_000_000, &0, &86_400, &3_600),
        Err(Ok(AjoError::InsufficientStake))
    );

    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &4,
            &10_000_000,
            &-1,
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::InsufficientStake))
    );
}

#[test]
fn create_circle_rejects_stake_calculation_overflow() {
    let f = setup();
    let creator = Address::generate(&f.env);

    assert_eq!(
        f.client.try_create_circle(
            &creator,
            &f.token_id,
            &3,
            &i128::MAX,
            &i128::MAX,
            &86_400,
            &3_600,
        ),
        Err(Ok(AjoError::ArithmeticOverflow))
    );
}

#[test]
fn join_until_full_activates_circle_and_sets_start_time() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000; // 3 members => min stake = 2 * contribution

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &3,
        &contribution,
        &stake,
        &86_400,
        &3_600,
    );

    let m1 = mint_member(&f, 50_000_000);
    let m2 = mint_member(&f, 50_000_000);
    let m3 = mint_member(&f, 50_000_000);

    f.env.ledger().set_timestamp(1_000);
    f.client.join(&id, &m1);
    let c1 = f.client.get_circle(&id);
    assert_eq!(c1.status, Status::Open);
    assert_eq!(c1.start_time, 0);
    assert_eq!(c1.members.len(), 1);
    assert_eq!(f.token.balance(&f.contract_id), stake);
    assert_eq!(f.token.balance(&m1), 30_000_000);

    f.env.ledger().set_timestamp(2_000);
    f.client.join(&id, &m2);
    let c2 = f.client.get_circle(&id);
    assert_eq!(c2.status, Status::Open);
    assert_eq!(c2.start_time, 0);
    assert_eq!(c2.members.len(), 2);
    assert_eq!(f.token.balance(&f.contract_id), 2 * stake);

    // Final member fills the circle and sets start_time to the current ledger timestamp.
    f.env.ledger().set_timestamp(1_700_000_123);
    f.client.join(&id, &m3);

    // Exact MemberJoined event emitted for the activating join.
    let expected_join_event = MemberJoined {
        circle_id: id,
        member: m3.clone(),
        member_count: 3,
        activated: true,
        start_time: 1_700_000_123,
    };
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.contract_id)
            .events(),
        &[expected_join_event.to_xdr(&f.env, &f.contract_id)]
    );

    let c3 = f.client.get_circle(&id);
    assert_eq!(c3.status, Status::Active);
    assert_eq!(c3.start_time, 1_700_000_123);
    assert_eq!(c3.members.len(), 3);
    assert_eq!(c3.members.get(0), Some(m1.clone()));
    assert_eq!(c3.members.get(1), Some(m2.clone()));
    assert_eq!(c3.members.get(2), Some(m3.clone()));
    assert_eq!(f.token.balance(&f.contract_id), 3 * stake);

    for m in [&m1, &m2, &m3] {
        let state = f.client.get_member(&id, m);
        assert_eq!(
            state,
            MemberState {
                stake_left: stake,
                missed: 0,
                stake_withdrawn: false,
            }
        );
    }
}

#[test]
fn join_when_full_fails() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 10_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &stake, &3_600, &600);

    let m1 = mint_member(&f, stake);
    let m2 = mint_member(&f, stake);
    let m3 = mint_member(&f, stake);

    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    assert_eq!(f.client.try_join(&id, &m3), Err(Ok(AjoError::CircleFull)));
    assert_eq!(f.token.balance(&m3), stake);
    assert_eq!(f.token.balance(&f.contract_id), 2 * stake);
    assert_eq!(f.client.get_circle(&id).members.len(), 2);
}

#[test]
fn join_twice_fails() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 20_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &3, &10_000_000, &stake, &3_600, &600);

    let m1 = mint_member(&f, 100_000_000);
    f.client.join(&id, &m1);

    // Joining twice while Open fails with AlreadyMember.
    assert_eq!(f.client.try_join(&id, &m1), Err(Ok(AjoError::AlreadyMember)));
    assert_eq!(f.token.balance(&m1), 80_000_000);
    assert_eq!(f.token.balance(&f.contract_id), stake);

    // Fill the circle, then verify joining again while Active also fails with AlreadyMember.
    let m2 = mint_member(&f, stake);
    let m3 = mint_member(&f, stake);
    f.client.join(&id, &m2);
    f.client.join(&id, &m3);
    assert_eq!(f.client.try_join(&id, &m1), Err(Ok(AjoError::AlreadyMember)));
}

#[test]
fn join_failed_transfer_leaves_no_partial_state() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 20_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &20_000_000, &stake, &3_600, &600);

    let m1 = mint_member(&f, stake);
    let underfunded = mint_member(&f, stake - 1);

    f.client.join(&id, &m1);

    // Attempting to join without enough balance causes the token transfer to fail.
    assert!(f.client.try_join(&id, &underfunded).is_err());

    // Verify all state changes were rolled back cleanly.
    let circle = f.client.get_circle(&id);
    assert_eq!(circle.status, Status::Open);
    assert_eq!(circle.start_time, 0);
    assert_eq!(circle.members.len(), 1);
    assert_eq!(circle.members.get(0), Some(m1));
    assert_eq!(
        f.client.try_get_member(&id, &underfunded),
        Err(Ok(AjoError::NotMember))
    );
    assert_eq!(f.token.balance(&underfunded), stake - 1);
    assert_eq!(f.token.balance(&f.contract_id), stake);
}

#[test]
fn leave_refunds_stake_exactly_and_preserves_order() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 30_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &4, &10_000_000, &stake, &3_600, &600);

    let alice = mint_member(&f, 40_000_000);
    let bob = mint_member(&f, 40_000_000);
    let carol = mint_member(&f, 40_000_000);
    let outsider = mint_member(&f, 40_000_000);

    f.client.join(&id, &alice);
    f.client.join(&id, &bob);
    f.client.join(&id, &carol);
    assert_eq!(f.token.balance(&f.contract_id), 3 * stake);

    // Non-member cannot leave.
    assert_eq!(
        f.client.try_leave(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    // Bob leaves: gets full stake back and remaining order is [alice, carol].
    f.client.leave(&id, &bob);

    // Exact MemberLeft event emitted by the leave invocation.
    let expected_leave_event = MemberLeft {
        circle_id: id,
        member: bob.clone(),
        stake_refunded: stake,
        member_count: 2,
    };
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.contract_id)
            .events(),
        &[expected_leave_event.to_xdr(&f.env, &f.contract_id)]
    );

    assert_eq!(f.token.balance(&bob), 40_000_000);
    assert_eq!(f.token.balance(&f.contract_id), 2 * stake);
    assert_eq!(
        f.client.try_get_member(&id, &bob),
        Err(Ok(AjoError::NotMember))
    );

    let circle = f.client.get_circle(&id);
    assert_eq!(circle.status, Status::Open);
    assert_eq!(circle.members.len(), 2);
    assert_eq!(circle.members.get(0), Some(alice));
    assert_eq!(circle.members.get(1), Some(carol));

    // Leaving twice fails.
    assert_eq!(f.client.try_leave(&id, &bob), Err(Ok(AjoError::NotMember)));

    // Bob can re-join while the circle is still Open.
    f.client.join(&id, &bob);
    assert_eq!(f.token.balance(&bob), 10_000_000);
    assert_eq!(f.token.balance(&f.contract_id), 3 * stake);
    assert_eq!(f.client.get_circle(&id).members.get(2), Some(bob));
}

#[test]
fn leave_after_active_fails() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 10_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &stake, &3_600, &600);

    let m1 = mint_member(&f, stake);
    let m2 = mint_member(&f, stake);

    f.client.join(&id, &m1);
    f.client.join(&id, &m2);
    assert_eq!(f.client.get_circle(&id).status, Status::Active);

    assert_eq!(
        f.client.try_leave(&id, &m1),
        Err(Ok(AjoError::CircleNotOpen))
    );
    assert_eq!(f.token.balance(&m1), 0);
    assert_eq!(f.token.balance(&f.contract_id), 2 * stake);
    assert_eq!(f.client.get_circle(&id).members.len(), 2);
}

#[test]
fn contract_token_balance_matches_expected_totals_across_joins_and_leaves() {
    let f = setup();
    let creator = Address::generate(&f.env);

    let stake_a: i128 = 20_000_000;
    let stake_b: i128 = 35_000_000;

    let circle_a = f
        .client
        .create_circle(&creator, &f.token_id, &3, &10_000_000, &stake_a, &3_600, &300);
    let circle_b = f
        .client
        .create_circle(&creator, &f.token_id, &4, &10_000_000, &stake_b, &7_200, &600);

    let u1 = mint_member(&f, 100_000_000);
    let u2 = mint_member(&f, 100_000_000);
    let u3 = mint_member(&f, 100_000_000);

    let mut expected_balance: i128 = 0;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.join(&circle_a, &u1);
    expected_balance += stake_a;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.join(&circle_b, &u1);
    expected_balance += stake_b;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.join(&circle_a, &u2);
    expected_balance += stake_a;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.leave(&circle_a, &u1);
    expected_balance -= stake_a;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.join(&circle_b, &u2);
    expected_balance += stake_b;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.join(&circle_a, &u3);
    expected_balance += stake_a;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    f.client.leave(&circle_b, &u2);
    expected_balance -= stake_b;
    assert_eq!(f.token.balance(&f.contract_id), expected_balance);

    // Circle A has 2 members (u2, u3), Circle B has 1 member (u1).
    assert_eq!(expected_balance, 2 * stake_a + stake_b);
    assert_eq!(f.token.balance(&f.contract_id), 2 * stake_a + stake_b);
    assert_eq!(f.token.balance(&u1), 100_000_000 - stake_b);
    assert_eq!(f.token.balance(&u2), 100_000_000 - stake_a);
    assert_eq!(f.token.balance(&u3), 100_000_000 - stake_a);
}

#[test]
fn views_handle_missing_circle_and_paid_helper() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let member = Address::generate(&f.env);

    assert_eq!(
        f.client.try_get_circle(&999),
        Err(Ok(AjoError::CircleNotFound))
    );
    assert_eq!(
        f.client.try_get_member(&999, &member),
        Err(Ok(AjoError::CircleNotFound))
    );
    assert_eq!(
        f.client.try_get_round_info(&999),
        Err(Ok(AjoError::CircleNotFound))
    );
    assert!(!f.client.has_paid(&999, &0, &member));

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &10_000_000, &3_600, &0);
    assert_eq!(
        f.client.try_get_round_info(&id),
        Err(Ok(AjoError::CircleNotActive))
    );
    assert!(!f.client.has_paid(&id, &0, &member));

    f.env.as_contract(&f.contract_id, || {
        storage::set_paid(&f.env, id, 0, &member);
    });
    assert!(f.client.has_paid(&id, &0, &member));
    assert!(!f.client.has_paid(&id, &1, &member));
}

#[test]
fn require_auth_is_checked_for_create_join_and_leave() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 20_000_000;
    let member = mint_member(&f, stake);

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &3, &10_000_000, &stake, &3_600, &600);
    let create_auths = f.env.auths();
    assert_eq!(create_auths.len(), 1);
    assert_eq!(create_auths[0].0, creator);

    f.client.join(&id, &member);
    let join_auths = f.env.auths();
    assert_eq!(join_auths.len(), 1);
    assert_eq!(join_auths[0].0, member);

    f.client.leave(&id, &member);
    let leave_auths = f.env.auths();
    assert_eq!(leave_auths.len(), 1);
    assert_eq!(leave_auths[0].0, member);
}

#[test]
fn happy_path_four_members_checks_balance_invariant_after_every_step() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 30_000_000; // 4 members => min stake = 3 * contribution
    let pot: i128 = 3 * contribution;
    let period_secs: u64 = 86_400;
    let grace_secs: u64 = 3_600;
    let start_ts: u64 = 1_700_000_000;
    let initial_bal: i128 = 100_000_000;

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &4,
        &contribution,
        &stake,
        &period_secs,
        &grace_secs,
    );
    assert_circle_balance_invariant(&f, id);

    let members = [
        mint_member(&f, initial_bal),
        mint_member(&f, initial_bal),
        mint_member(&f, initial_bal),
        mint_member(&f, initial_bal),
    ];

    f.env.ledger().set_timestamp(start_ts);
    for m in &members {
        f.client.join(&id, m);
        assert_circle_balance_invariant(&f, id);
    }

    let circle = f.client.get_circle(&id);
    assert_eq!(circle.status, Status::Active);
    assert_eq!(circle.start_time, start_ts);

    for round in 0..4u32 {
        let recipient = &members[round as usize];
        let expected_start = start_ts + u64::from(round) * period_secs;
        let expected_end = start_ts + u64::from(round + 1) * period_secs;

        let info0 = f.client.get_round_info(&id);
        assert_eq!(
            info0,
            RoundInfo {
                round,
                recipient: recipient.clone(),
                start_time: expected_start,
                end_time: expected_end,
                paid_count: 0,
                can_settle: false,
            }
        );

        f.env.ledger().set_timestamp(expected_start + 100);

        let mut paid_so_far: u32 = 0;
        for (idx, m) in members.iter().enumerate() {
            if idx as u32 == round {
                continue;
            }
            f.client.contribute(&id, m);

            let expected_contrib_event = Contributed {
                circle_id: id,
                round,
                member: m.clone(),
                amount: contribution,
            };
            assert_eq!(
                f.env
                    .events()
                    .all()
                    .filter_by_contract(&f.contract_id)
                    .events(),
                &[expected_contrib_event.to_xdr(&f.env, &f.contract_id)]
            );

            paid_so_far += 1;
            assert!(f.client.has_paid(&id, &round, m));
            assert_circle_balance_invariant(&f, id);

            let info = f.client.get_round_info(&id);
            assert_eq!(info.paid_count, paid_so_far);
            assert_eq!(info.can_settle, paid_so_far == 3);
        }

        let recipient_before = f.token.balance(recipient);
        f.client.settle_round(&id);

        let expected_settle_event = RoundSettled {
            circle_id: id,
            round,
            recipient: recipient.clone(),
            pot,
            covered_from_stake: 0,
        };
        assert_eq!(
            f.env
                .events()
                .all()
                .filter_by_contract(&f.contract_id)
                .events(),
            &[expected_settle_event.to_xdr(&f.env, &f.contract_id)]
        );
        // Settle is permissionless (no auth required).
        assert!(f.env.auths().is_empty());

        assert_eq!(f.token.balance(recipient), recipient_before + pot);
        assert_circle_balance_invariant(&f, id);
    }

    let completed = f.client.get_circle(&id);
    assert_eq!(completed.status, Status::Completed);
    assert_eq!(completed.current_round, 4);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::CircleNotActive))
    );
    assert_eq!(
        f.client.try_get_round_info(&id),
        Err(Ok(AjoError::CircleNotActive))
    );
    assert_eq!(
        f.client.try_contribute(&id, &members[0]),
        Err(Ok(AjoError::CircleNotActive))
    );

    // Every member withdraws their full stake; check invariant after every withdrawal.
    for m in &members {
        let withdrawn = f.client.withdraw_stake(&id, m);
        assert_eq!(withdrawn, stake);

        let expected_withdraw_event = StakeWithdrawn {
            circle_id: id,
            member: m.clone(),
            amount: stake,
        };
        assert_eq!(
            f.env
                .events()
                .all()
                .filter_by_contract(&f.contract_id)
                .events(),
            &[expected_withdraw_event.to_xdr(&f.env, &f.contract_id)]
        );

        let m_state = f.client.get_member(&id, m);
        assert_eq!(m_state.stake_left, 0);
        assert_eq!(m_state.missed, 0);
        assert!(m_state.stake_withdrawn);
        assert_circle_balance_invariant(&f, id);
    }

    // After full completion and all withdrawals, contract balance is exactly 0
    // and every member ends up with their exact starting balance.
    assert_eq!(f.token.balance(&f.contract_id), 0);
    for m in &members {
        assert_eq!(f.token.balance(m), initial_bal);
    }
}

#[test]
fn recipient_cannot_contribute_in_their_own_round() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &3, &contribution, &stake, &1_000, &200);

    let m0 = mint_member(&f, 100_000_000);
    let m1 = mint_member(&f, 100_000_000);
    let m2 = mint_member(&f, 100_000_000);

    f.env.ledger().set_timestamp(10_000);
    f.client.join(&id, &m0);
    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    // Round 0 recipient is m0; m0 cannot contribute.
    assert_eq!(
        f.client.try_contribute(&id, &m0),
        Err(Ok(AjoError::RecipientDoesNotPay))
    );
    assert!(!f.client.has_paid(&id, &0, &m0));

    // m1 and m2 pay; round 0 settles early.
    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);
    f.client.settle_round(&id);

    // Round 1 recipient is m1; m1 cannot contribute, while m0 can.
    assert_eq!(
        f.client.try_contribute(&id, &m1),
        Err(Ok(AjoError::RecipientDoesNotPay))
    );
    f.client.contribute(&id, &m0);
    assert!(f.client.has_paid(&id, &1, &m0));
}

#[test]
fn one_member_misses_a_round_stake_covers_and_recipient_paid_in_full() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 30_000_000;
    let pot: i128 = 3 * contribution;
    let period_secs: u64 = 1_000;
    let grace_secs: u64 = 200;
    let initial_bal: i128 = 100_000_000;

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &4,
        &contribution,
        &stake,
        &period_secs,
        &grace_secs,
    );

    let m0 = mint_member(&f, initial_bal);
    let m1 = mint_member(&f, initial_bal);
    let m2 = mint_member(&f, initial_bal);
    let m3 = mint_member(&f, initial_bal);
    let members = [&m0, &m1, &m2, &m3];

    f.env.ledger().set_timestamp(5_000);
    for m in members {
        f.client.join(&id, m);
    }

    // Round 0 (recipient m0): m1 and m2 pay, m3 misses.
    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);

    // Move past round 0 + grace (5000 + 1000 + 200 = 6200) and settle.
    f.env.ledger().set_timestamp(6_200);
    let m0_before = f.token.balance(&m0);
    f.client.settle_round(&id);

    let expected_event = RoundSettled {
        circle_id: id,
        round: 0,
        recipient: m0.clone(),
        pot,
        covered_from_stake: 1,
    };
    assert_eq!(
        f.env
            .events()
            .all()
            .filter_by_contract(&f.contract_id)
            .events(),
        &[expected_event.to_xdr(&f.env, &f.contract_id)]
    );

    assert_eq!(f.token.balance(&m0), m0_before + pot);
    let m3_state = f.client.get_member(&id, &m3);
    assert_eq!(m3_state.missed, 1);
    assert_eq!(m3_state.stake_left, stake - contribution);
    assert_eq!(f.client.get_member(&id, &m1).stake_left, stake);
    assert_eq!(f.client.get_member(&id, &m2).stake_left, stake);
    assert_circle_balance_invariant(&f, id);

    // Remaining rounds 1, 2, 3: all non-recipients pay on time.
    for round in 1..4u32 {
        let round_start = 5_000 + u64::from(round) * period_secs;
        f.env.ledger().set_timestamp(round_start + 50);
        for (idx, m) in members.iter().enumerate() {
            if idx as u32 != round {
                f.client.contribute(&id, m);
            }
        }
        f.client.settle_round(&id);
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    assert_eq!(f.client.withdraw_stake(&id, &m0), stake);
    assert_eq!(f.client.withdraw_stake(&id, &m1), stake);
    assert_eq!(f.client.withdraw_stake(&id, &m2), stake);
    assert_eq!(f.client.withdraw_stake(&id, &m3), stake - contribution);

    // Contract balance is exactly 0 and every member's balance reconciles.
    assert_eq!(f.token.balance(&f.contract_id), 0);
    for m in members {
        assert_eq!(f.token.balance(m), initial_bal);
    }
}

#[test]
fn worst_case_members_never_pay_any_round_all_recipients_paid_and_balances_reconcile() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 30_000_000; // Exact minimum: 3 * contribution
    let pot: i128 = 3 * contribution;
    let period_secs: u64 = 1_000;
    let grace_secs: u64 = 200;
    let start_ts: u64 = 10_000;
    let initial_bal: i128 = 100_000_000;

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &4,
        &contribution,
        &stake,
        &period_secs,
        &grace_secs,
    );

    // m0 receives first (round 0) and never pays rounds 1, 2, 3.
    // m3 receives last (round 3) and never pays rounds 0, 1, 2 (never pays at all).
    // m1 and m2 pay every round where they are not the recipient.
    let m0 = mint_member(&f, initial_bal);
    let m1 = mint_member(&f, initial_bal);
    let m2 = mint_member(&f, initial_bal);
    let m3 = mint_member(&f, initial_bal);
    let members = [&m0, &m1, &m2, &m3];

    f.env.ledger().set_timestamp(start_ts);
    for m in members {
        f.client.join(&id, m);
    }

    let mut total_deposited: i128 = 4 * stake;
    let mut total_paid_out: i128 = 0;

    for round in 0..4u32 {
        let round_start = start_ts + u64::from(round) * period_secs;
        let grace_end = start_ts + u64::from(round + 1) * period_secs + grace_secs;

        f.env.ledger().set_timestamp(round_start + 10);
        if round != 1 {
            f.client.contribute(&id, &m1);
            total_deposited += contribution;
        }
        if round != 2 {
            f.client.contribute(&id, &m2);
            total_deposited += contribution;
        }
        assert_circle_balance_invariant(&f, id);

        f.env.ledger().set_timestamp(grace_end);
        let recipient = members[round as usize];
        let recipient_before = f.token.balance(recipient);
        f.client.settle_round(&id);

        let expected_covered = if round == 0 || round == 3 { 1 } else { 2 };
        let expected_event = RoundSettled {
            circle_id: id,
            round,
            recipient: recipient.clone(),
            pot,
            covered_from_stake: expected_covered,
        };
        assert_eq!(
            f.env
                .events()
                .all()
                .filter_by_contract(&f.contract_id)
                .events(),
            &[expected_event.to_xdr(&f.env, &f.contract_id)]
        );

        // Every recipient, including the last round (m3), receives the exact full pot.
        assert_eq!(f.token.balance(recipient), recipient_before + pot);
        total_paid_out += pot;
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    // Both defaulters exhausted their exact minimum stake (3 missed rounds, stake_left == 0).
    let s0 = f.client.get_member(&id, &m0);
    assert_eq!(s0.missed, 3);
    assert_eq!(s0.stake_left, 0);

    let s3 = f.client.get_member(&id, &m3);
    assert_eq!(s3.missed, 3);
    assert_eq!(s3.stake_left, 0);

    let s1 = f.client.get_member(&id, &m1);
    assert_eq!(s1.missed, 0);
    assert_eq!(s1.stake_left, stake);

    let s2 = f.client.get_member(&id, &m2);
    assert_eq!(s2.missed, 0);
    assert_eq!(s2.stake_left, stake);

    let mut total_withdrawn: i128 = 0;
    for m in members {
        total_withdrawn += f.client.withdraw_stake(&id, m);
    }

    // Zero-stake defaulters still marked withdrawn and cannot withdraw twice.
    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::StakeAlreadyWithdrawn))
    );
    assert_eq!(
        f.client.try_withdraw_stake(&id, &m3),
        Err(Ok(AjoError::StakeAlreadyWithdrawn))
    );

    // Invariant 5: contract balance is 0 and deposits == payouts + withdrawals.
    assert_eq!(f.token.balance(&f.contract_id), 0);
    assert_eq!(total_deposited, total_paid_out + total_withdrawn);
    for m in members {
        assert_eq!(f.token.balance(m), initial_bal);
    }
}

#[test]
fn settle_round_too_early_fails_and_succeeds_early_only_when_all_non_recipients_paid() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;
    let period_secs: u64 = 1_000;
    let grace_secs: u64 = 200;
    let start_ts: u64 = 10_000;

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &3,
        &contribution,
        &stake,
        &period_secs,
        &grace_secs,
    );

    let m0 = mint_member(&f, 100_000_000);
    let m1 = mint_member(&f, 100_000_000);
    let m2 = mint_member(&f, 100_000_000);

    f.env.ledger().set_timestamp(start_ts);
    f.client.join(&id, &m0);
    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    // 0 paid, before grace_end (11_200): cannot settle.
    assert!(!f.client.get_round_info(&id).can_settle);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );

    // Only 1 of 2 non-recipients paid, 1 second before grace_end: still cannot settle.
    f.client.contribute(&id, &m1);
    f.env.ledger().set_timestamp(11_199);
    let info_partial = f.client.get_round_info(&id);
    assert_eq!(info_partial.paid_count, 1);
    assert!(!info_partial.can_settle);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );

    // Second non-recipient pays (still before grace_end): now settles early.
    f.env.ledger().set_timestamp(10_500);
    f.client.contribute(&id, &m2);
    assert!(f.client.get_round_info(&id).can_settle);
    f.client.settle_round(&id);
    assert!(f.env.auths().is_empty());
    assert_eq!(f.client.get_circle(&id).current_round, 1);

    // Round 1 (grace_end = 10_000 + 2 * 1_000 + 200 = 12_200): nobody pays.
    f.env.ledger().set_timestamp(12_199);
    assert!(!f.client.get_round_info(&id).can_settle);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );

    // Exactly at grace_end (12_200): settle succeeds.
    f.env.ledger().set_timestamp(12_200);
    assert!(f.client.get_round_info(&id).can_settle);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).current_round, 2);
}

#[test]
fn contribute_rejects_double_payment_non_member_wrong_status_and_closed_window() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &3, &contribution, &stake, &1_000, &200);

    let m0 = mint_member(&f, 100_000_000);
    let m1 = mint_member(&f, 100_000_000);
    let m2 = mint_member(&f, 100_000_000);
    let outsider = mint_member(&f, 100_000_000);

    f.env.ledger().set_timestamp(10_000);
    f.client.join(&id, &m0);

    // Circle still Open.
    assert_eq!(
        f.client.try_contribute(&id, &m0),
        Err(Ok(AjoError::CircleNotActive))
    );

    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    // Non-member rejected.
    assert_eq!(
        f.client.try_contribute(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    // First payment succeeds and checks member auth.
    f.client.contribute(&id, &m1);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, m1);

    // Double payment in same round fails.
    assert_eq!(
        f.client.try_contribute(&id, &m1),
        Err(Ok(AjoError::AlreadyPaid))
    );

    // At grace_end (10_000 + 1_000 + 200 = 11_200), contribution window is closed.
    f.env.ledger().set_timestamp(11_200);
    assert_eq!(
        f.client.try_contribute(&id, &m2),
        Err(Ok(AjoError::ContributionWindowClosed))
    );
    assert!(!f.client.has_paid(&id, &0, &m2));
}

#[test]
fn withdraw_stake_rejects_before_completed_double_withdraw_and_non_member() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 10_000_000; // 2 members => min stake = 1 * contribution

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &contribution, &stake, &1_000, &200);

    let m0 = mint_member(&f, 50_000_000);
    let m1 = mint_member(&f, 50_000_000);
    let outsider = mint_member(&f, 50_000_000);

    f.env.ledger().set_timestamp(1_000);
    f.client.join(&id, &m0);

    // Open circle: withdraw fails.
    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::CircleNotCompleted))
    );

    f.client.join(&id, &m1);

    // Active circle: withdraw fails.
    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::CircleNotCompleted))
    );

    // Complete both rounds.
    f.client.contribute(&id, &m1);
    f.client.settle_round(&id);
    f.client.contribute(&id, &m0);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    // Non-member fails.
    assert_eq!(
        f.client.try_withdraw_stake(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    // First withdrawal succeeds and requires member auth.
    let amount = f.client.withdraw_stake(&id, &m0);
    assert_eq!(amount, stake);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, m0);

    // Double withdrawal fails.
    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::StakeAlreadyWithdrawn))
    );

    // m1 withdraws; contract balance reaches 0.
    assert_eq!(f.client.withdraw_stake(&id, &m1), stake);
    assert_eq!(f.token.balance(&f.contract_id), 0);
}

#[test]
fn round_bounds_overflow_returns_arithmetic_overflow() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 10_000_000;

    // Case 1: start_time + (round + 1) * period_secs overflows u64.
    let id1 = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &stake, &u64::MAX, &0);
    let m0 = mint_member(&f, 50_000_000);
    let m1 = mint_member(&f, 50_000_000);

    f.env.ledger().set_timestamp(100);
    f.client.join(&id1, &m0);
    f.client.join(&id1, &m1);

    assert_eq!(
        f.client.try_get_round_info(&id1),
        Err(Ok(AjoError::ArithmeticOverflow))
    );
    assert_eq!(
        f.client.try_contribute(&id1, &m1),
        Err(Ok(AjoError::ArithmeticOverflow))
    );
    assert_eq!(
        f.client.try_settle_round(&id1),
        Err(Ok(AjoError::ArithmeticOverflow))
    );

    // Case 2: round_end + grace_secs overflows u64.
    let id2 = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &stake, &1_000, &u64::MAX);
    f.client.join(&id2, &m0);
    f.client.join(&id2, &m1);

    assert_eq!(
        f.client.try_get_round_info(&id2),
        Err(Ok(AjoError::ArithmeticOverflow))
    );
    assert_eq!(
        f.client.try_contribute(&id2, &m1),
        Err(Ok(AjoError::ArithmeticOverflow))
    );
    assert_eq!(
        f.client.try_settle_round(&id2),
        Err(Ok(AjoError::ArithmeticOverflow))
    );
}

#[test]
fn extend_ttl_bumps_circle_members_and_instance_permissionlessly() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 20_000_000;

    // Missing circle fails cleanly.
    assert_eq!(
        f.client.try_extend_ttl(&999),
        Err(Ok(AjoError::CircleNotFound))
    );

    f.env.ledger().set_sequence_number(100);
    let id = f
        .client
        .create_circle(&creator, &f.token_id, &3, &10_000_000, &stake, &1_000, &200);

    let m0 = mint_member(&f, 50_000_000);
    let m1 = mint_member(&f, 50_000_000);
    let m2 = mint_member(&f, 50_000_000);

    f.client.join(&id, &m0);
    f.client.join(&id, &m1);
    f.client.join(&id, &m2);
    f.client.contribute(&id, &m1);

    // Advance ledger sequence far enough that remaining TTL drops below threshold.
    f.env.ledger().set_sequence_number(100_100);

    f.env.as_contract(&f.contract_id, || {
        assert!(
            f.env.storage().instance().get_ttl() < storage::PERSISTENT_LIFETIME_THRESHOLD
        );
        assert!(
            f.env.storage().persistent().get_ttl(&DataKey::Circle(id))
                < storage::PERSISTENT_LIFETIME_THRESHOLD
        );
        for m in [&m0, &m1, &m2] {
            assert!(
                f.env
                    .storage()
                    .persistent()
                    .get_ttl(&DataKey::Member(id, m.clone()))
                    < storage::PERSISTENT_LIFETIME_THRESHOLD
            );
        }
    });

    // Anyone can call extend_ttl without auth.
    f.client.extend_ttl(&id);
    assert!(f.env.auths().is_empty());

    f.env.as_contract(&f.contract_id, || {
        assert_eq!(
            f.env.storage().instance().get_ttl(),
            storage::PERSISTENT_BUMP_AMOUNT
        );
        assert_eq!(
            f.env.storage().persistent().get_ttl(&DataKey::Circle(id)),
            storage::PERSISTENT_BUMP_AMOUNT
        );
        for m in [&m0, &m1, &m2] {
            assert_eq!(
                f.env
                    .storage()
                    .persistent()
                    .get_ttl(&DataKey::Member(id, m.clone())),
                storage::PERSISTENT_BUMP_AMOUNT
            );
        }
        assert_eq!(
            f.env
                .storage()
                .persistent()
                .get_ttl(&DataKey::Paid(id, 0, m1.clone())),
            storage::PERSISTENT_BUMP_AMOUNT
        );
    });
}

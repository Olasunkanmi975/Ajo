#![cfg(test)]

use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Events, IssuerFlags, Ledger,
    },
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Event, IntoVal, TryFromVal, Val, Vec,
};

use crate::{
    storage, AjoContract, AjoContractClient, AjoError, Circle, CircleCreated, Contributed, DataKey,
    MemberJoined, MemberLeft, MemberState, PayoutClaimed, RoundInfo, RoundSettled, StakeWithdrawn,
    Status, MAX_MEMBERS,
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
    token_contract.issuer().set_flag(IssuerFlags::RevocableFlag);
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
/// remaining stakes + contributions held for the current round + unclaimed payouts.
fn assert_circle_balance_invariant(f: &TestFixture, circle_id: u64) {
    let circle = f.client.get_circle(&circle_id);
    let mut expected: i128 = 0;

    for i in 0..circle.members.len() {
        let member = circle.members.get(i).unwrap();
        let state = f.client.get_member(&circle_id, &member);
        assert!(state.stake_left >= 0);
        assert!(state.claimable >= 0);
        expected += state.stake_left;
        expected += state.claimable;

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
        round_start: 0,
        current_round: 0,
    };

    let circle_val: Val = circle.clone().into_val(&env);
    assert_eq!(Circle::try_from_val(&env, &circle_val).unwrap(), circle);

    let member_state = MemberState {
        stake_left: 30_000_000,
        missed: 0,
        stake_withdrawn: false,
        claimable: 0,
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
    assert_eq!(circle.round_start, 0);
    assert_eq!(circle.current_round, 0);

    assert_eq!(
        f.client.try_get_member(&id1, &creator),
        Err(Ok(AjoError::NotMember))
    );
    assert!(!f.client.has_paid(&id1, &0, &creator));
    assert_eq!(f.token.balance(&f.contract_id), 0);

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
fn join_until_full_activates_circle_and_sets_start_time_and_round_start() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;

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
    assert_eq!(c1.round_start, 0);
    assert_eq!(c1.members.len(), 1);
    assert_eq!(f.token.balance(&f.contract_id), stake);
    assert_eq!(f.token.balance(&m1), 30_000_000);

    f.env.ledger().set_timestamp(2_000);
    f.client.join(&id, &m2);
    let c2 = f.client.get_circle(&id);
    assert_eq!(c2.status, Status::Open);
    assert_eq!(c2.start_time, 0);
    assert_eq!(c2.round_start, 0);
    assert_eq!(c2.members.len(), 2);
    assert_eq!(f.token.balance(&f.contract_id), 2 * stake);

    f.env.ledger().set_timestamp(1_700_000_123);
    f.client.join(&id, &m3);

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
    assert_eq!(c3.round_start, 1_700_000_123);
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
                claimable: 0,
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

    assert_eq!(f.client.try_join(&id, &m1), Err(Ok(AjoError::AlreadyMember)));
    assert_eq!(f.token.balance(&m1), 80_000_000);
    assert_eq!(f.token.balance(&f.contract_id), stake);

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

    assert!(f.client.try_join(&id, &underfunded).is_err());

    let circle = f.client.get_circle(&id);
    assert_eq!(circle.status, Status::Open);
    assert_eq!(circle.start_time, 0);
    assert_eq!(circle.round_start, 0);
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

    assert_eq!(
        f.client.try_leave(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    f.client.leave(&id, &bob);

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

    assert_eq!(f.client.try_leave(&id, &bob), Err(Ok(AjoError::NotMember)));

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
fn circle_count_tracks_created_circles() {
    let f = setup();
    let creator = Address::generate(&f.env);

    assert_eq!(f.client.circle_count(), 0);

    // Failed creation does not increment circle_count.
    assert_eq!(
        f.client.try_create_circle(&creator, &f.token_id, &1, &10_000_000, &10_000_000, &3_600, &0),
        Err(Ok(AjoError::InvalidMaxMembers))
    );
    assert_eq!(f.client.circle_count(), 0);

    let id1 = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &10_000_000, &3_600, &0);
    assert_eq!(id1, 1);
    assert_eq!(f.client.circle_count(), 1);

    // Joins and leaves do not change circle_count.
    let m1 = mint_member(&f, 20_000_000);
    f.client.join(&id1, &m1);
    f.client.leave(&id1, &m1);
    assert_eq!(f.client.circle_count(), 1);

    let id2 = f
        .client
        .create_circle(&creator, &f.token_id, &3, &5_000_000, &10_000_000, &3_600, &0);
    assert_eq!(id2, 2);
    assert_eq!(f.client.circle_count(), 2);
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
    let stake: i128 = 30_000_000;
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
    assert_eq!(circle.round_start, start_ts);

    let mut current_round_start = start_ts;
    for round in 0..4u32 {
        let recipient = &members[round as usize];
        let expected_end = current_round_start + period_secs;

        let info0 = f.client.get_round_info(&id);
        assert_eq!(
            info0,
            RoundInfo {
                round,
                recipient: recipient.clone(),
                start_time: current_round_start,
                end_time: expected_end,
                paid_count: 0,
                can_settle: false,
            }
        );

        f.env.ledger().set_timestamp(current_round_start + 100);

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

            // Even once all 3 non-recipients have paid, can_settle is still false before round_end.
            let info = f.client.get_round_info(&id);
            assert_eq!(info.paid_count, paid_so_far);
            assert!(!info.can_settle);
        }

        // Advance to round_end: now settleable.
        f.env.ledger().set_timestamp(expected_end);
        assert!(f.client.get_round_info(&id).can_settle);

        let recipient_bal_before = f.token.balance(recipient);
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
        assert!(f.env.auths().is_empty());

        // Pull payment: token balance did not move yet; pot is credited to claimable.
        assert_eq!(f.token.balance(recipient), recipient_bal_before);
        assert_eq!(f.client.get_member(&id, recipient).claimable, pot);
        assert_circle_balance_invariant(&f, id);

        // Recipient claims payout (rounds 0..2 while Active, round 3 while Completed).
        let claimed = f.client.claim_payout(&id, recipient);
        assert_eq!(claimed, pot);

        let expected_claim_event = PayoutClaimed {
            circle_id: id,
            member: recipient.clone(),
            amount: pot,
        };
        assert_eq!(
            f.env
                .events()
                .all()
                .filter_by_contract(&f.contract_id)
                .events(),
            &[expected_claim_event.to_xdr(&f.env, &f.contract_id)]
        );
        assert_eq!(f.token.balance(recipient), recipient_bal_before + pot);
        assert_eq!(f.client.get_member(&id, recipient).claimable, 0);
        assert_circle_balance_invariant(&f, id);

        current_round_start = expected_end;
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
        assert_eq!(m_state.claimable, 0);
        assert!(m_state.stake_withdrawn);
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(f.token.balance(&f.contract_id), 0);
    for m in &members {
        assert_eq!(f.token.balance(m), initial_bal);
    }
}

#[test]
fn settle_round_fails_before_round_end_even_when_all_paid_and_succeeds_at_round_end() {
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

    // Both non-recipients pay immediately.
    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);

    // Still before round_end (11_000): must fail even though everyone paid.
    f.env.ledger().set_timestamp(10_999);
    let info_before = f.client.get_round_info(&id);
    assert_eq!(info_before.paid_count, 2);
    assert!(!info_before.can_settle);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );

    // Exactly at round_end (11_000): succeeds because all non-recipients paid.
    f.env.ledger().set_timestamp(11_000);
    assert!(f.client.get_round_info(&id).can_settle);
    f.client.settle_round(&id);
    assert!(f.env.auths().is_empty());
    assert_eq!(f.client.get_circle(&id).current_round, 1);

    // Round 1 (round_start = 11_000, round_end = 12_000, grace_end = 12_200): only 1 of 2 pays.
    f.client.contribute(&id, &m0);

    // At round_end (12_000) and grace_end - 1 (12_199): still fails because not everyone paid.
    f.env.ledger().set_timestamp(12_000);
    assert!(!f.client.get_round_info(&id).can_settle);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );
    f.env.ledger().set_timestamp(12_199);
    assert!(!f.client.get_round_info(&id).can_settle);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );

    // At grace_end (12_200): succeeds and covers m2 from stake.
    f.env.ledger().set_timestamp(12_200);
    assert!(f.client.get_round_info(&id).can_settle);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).current_round, 2);
    assert_eq!(f.client.get_member(&id, &m2).missed, 1);
}

#[test]
fn late_settlement_is_harmless_and_next_round_accepts_contributions_without_slashing() {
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

    // Round 0: all non-recipients pay on time.
    f.env.ledger().set_timestamp(10_500);
    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);

    // Wait WAY past where round 1's old fixed calendar window (11_000..12_200) would have ended.
    let late_settle_ts: u64 = 50_000;
    f.env.ledger().set_timestamp(late_settle_ts);
    f.client.settle_round(&id);

    let circle = f.client.get_circle(&id);
    assert_eq!(circle.start_time, start_ts);
    assert_eq!(circle.round_start, late_settle_ts);
    assert_eq!(circle.current_round, 1);

    // Round 1 window is now [50_000, 51_000] with grace until 51_200.
    let info1 = f.client.get_round_info(&id);
    assert_eq!(
        info1,
        RoundInfo {
            round: 1,
            recipient: m1.clone(),
            start_time: 50_000,
            end_time: 51_000,
            paid_count: 0,
            can_settle: false,
        }
    );

    // Round 1 accepts contributions normally; nobody is auto-covered.
    f.env.ledger().set_timestamp(50_500);
    f.client.contribute(&id, &m0);
    f.client.contribute(&id, &m2);

    f.env.ledger().set_timestamp(51_000);
    f.client.settle_round(&id);

    for m in [&m0, &m1, &m2] {
        let state = f.client.get_member(&id, m);
        assert_eq!(state.missed, 0);
        assert_eq!(state.stake_left, stake);
    }
    assert_circle_balance_invariant(&f, id);
}

#[test]
fn circle_cannot_be_rushed_after_settling_round_zero() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;
    let period_secs: u64 = 1_000;
    let grace_secs: u64 = 200;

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

    f.env.ledger().set_timestamp(10_000);
    f.client.join(&id, &m0);
    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    // Round 0 paid and settled at t = 11_000.
    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);
    f.env.ledger().set_timestamp(11_000);
    f.client.settle_round(&id);

    // Round 1 starts at 11_000, so its new round_end is 12_000.
    f.env.ledger().set_timestamp(11_001);
    f.client.contribute(&id, &m0);
    f.client.contribute(&id, &m2);

    // Attempting to rush round 1 settlement before 12_000 fails.
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );
    f.env.ledger().set_timestamp(11_999);
    assert_eq!(
        f.client.try_settle_round(&id),
        Err(Ok(AjoError::RoundNotSettleable))
    );

    // At 12_000, settlement succeeds.
    f.env.ledger().set_timestamp(12_000);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).current_round, 2);
}

#[test]
fn blocked_recipient_does_not_block_settlement_and_only_their_claim_fails() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;
    let pot: i128 = 2 * contribution;
    let period_secs: u64 = 1_000;
    let grace_secs: u64 = 200;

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

    f.env.ledger().set_timestamp(10_000);
    f.client.join(&id, &m0);
    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    // Non-recipients pay for round 0 (recipient m0).
    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);

    // Deauthorize m0's trustline on the SAC so transfers to m0 fail.
    f.token_admin.set_authorized(&m0, &false);

    // settle_round STILL succeeds and advances to round 1.
    f.env.ledger().set_timestamp(11_000);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).current_round, 1);
    assert_eq!(f.client.get_member(&id, &m0).claimable, pot);
    assert_circle_balance_invariant(&f, id);

    // Only m0's claim_payout fails, and claimable is preserved on rollback.
    assert!(f.client.try_claim_payout(&id, &m0).is_err());
    assert_eq!(f.client.get_member(&id, &m0).claimable, pot);
    assert_circle_balance_invariant(&f, id);

    // Round 1 continues unhindered (m2 pays; m0 is covered from stake after grace).
    f.client.contribute(&id, &m2);
    f.env.ledger().set_timestamp(12_200);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).current_round, 2);

    // Healthy recipient m1 claims their payout cleanly.
    assert_eq!(f.client.claim_payout(&id, &m1), pot);
    assert_circle_balance_invariant(&f, id);

    // Once m0's trustline is re-authorized, m0 can claim their preserved payout.
    f.token_admin.set_authorized(&m0, &true);
    let m0_before = f.token.balance(&m0);
    assert_eq!(f.client.claim_payout(&id, &m0), pot);
    assert_eq!(f.token.balance(&m0), m0_before + pot);
    assert_eq!(f.client.get_member(&id, &m0).claimable, 0);
    assert_circle_balance_invariant(&f, id);
}

#[test]
fn claim_payout_handles_nothing_to_claim_double_claim_non_member_and_normal_claim() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 10_000_000;
    let pot: i128 = contribution;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &contribution, &stake, &1_000, &200);

    let m0 = mint_member(&f, 50_000_000);
    let m1 = mint_member(&f, 50_000_000);
    let outsider = mint_member(&f, 50_000_000);

    f.env.ledger().set_timestamp(1_000);
    f.client.join(&id, &m0);

    // Open circle rejected.
    assert_eq!(
        f.client.try_claim_payout(&id, &m0),
        Err(Ok(AjoError::CircleNotActive))
    );

    f.client.join(&id, &m1);

    // Non-member rejected.
    assert_eq!(
        f.client.try_claim_payout(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    // Nothing to claim before settlement.
    assert_eq!(
        f.client.try_claim_payout(&id, &m0),
        Err(Ok(AjoError::NothingToClaim))
    );
    assert_eq!(
        f.client.try_claim_payout(&id, &m1),
        Err(Ok(AjoError::NothingToClaim))
    );

    // Settle round 0 (recipient m0).
    f.client.contribute(&id, &m1);
    f.env.ledger().set_timestamp(2_000);
    f.client.settle_round(&id);

    // m1 still has nothing to claim.
    assert_eq!(
        f.client.try_claim_payout(&id, &m1),
        Err(Ok(AjoError::NothingToClaim))
    );

    // Normal claim by m0 while Active; verifies require_auth and event.
    let m0_before = f.token.balance(&m0);
    let claimed0 = f.client.claim_payout(&id, &m0);
    assert_eq!(claimed0, pot);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, m0);

    let expected_event = PayoutClaimed {
        circle_id: id,
        member: m0.clone(),
        amount: pot,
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

    // Double claim fails with NothingToClaim.
    assert_eq!(
        f.client.try_claim_payout(&id, &m0),
        Err(Ok(AjoError::NothingToClaim))
    );

    // Complete round 1 (recipient m1), withdraw stake first, then claim payout while Completed.
    f.client.contribute(&id, &m0);
    f.env.ledger().set_timestamp(3_000);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    assert_eq!(f.client.withdraw_stake(&id, &m1), stake);
    assert_eq!(f.client.claim_payout(&id, &m1), pot);
    assert_eq!(
        f.client.try_claim_payout(&id, &m1),
        Err(Ok(AjoError::NothingToClaim))
    );
    assert_eq!(f.client.withdraw_stake(&id, &m0), stake);
    assert_eq!(f.token.balance(&f.contract_id), 0);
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

    assert_eq!(
        f.client.try_contribute(&id, &m0),
        Err(Ok(AjoError::RecipientDoesNotPay))
    );
    assert!(!f.client.has_paid(&id, &0, &m0));

    f.client.contribute(&id, &m1);
    f.client.contribute(&id, &m2);
    f.env.ledger().set_timestamp(11_000);
    f.client.settle_round(&id);

    assert_eq!(
        f.client.try_contribute(&id, &m1),
        Err(Ok(AjoError::RecipientDoesNotPay))
    );
    f.client.contribute(&id, &m0);
    assert!(f.client.has_paid(&id, &1, &m0));
}

#[test]
fn one_member_misses_a_round_stake_covers_and_recipient_claims_full_pot() {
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

    // Move to grace_end (5000 + 1000 + 200 = 6200) and settle.
    f.env.ledger().set_timestamp(6_200);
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

    assert_eq!(f.client.get_member(&id, &m0).claimable, pot);
    let m3_state = f.client.get_member(&id, &m3);
    assert_eq!(m3_state.missed, 1);
    assert_eq!(m3_state.stake_left, stake - contribution);
    assert_eq!(f.client.get_member(&id, &m1).stake_left, stake);
    assert_eq!(f.client.get_member(&id, &m2).stake_left, stake);
    assert_circle_balance_invariant(&f, id);

    // Remaining rounds 1, 2, 3: all non-recipients pay on time, settle at each relative round_end.
    let mut now = 6_200u64;
    for round in 1..4u32 {
        f.env.ledger().set_timestamp(now + 50);
        for (idx, m) in members.iter().enumerate() {
            if idx as u32 != round {
                f.client.contribute(&id, m);
            }
        }
        now += period_secs;
        f.env.ledger().set_timestamp(now);
        f.client.settle_round(&id);
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    for m in members {
        assert_eq!(f.client.claim_payout(&id, m), pot);
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(f.client.withdraw_stake(&id, &m0), stake);
    assert_eq!(f.client.withdraw_stake(&id, &m1), stake);
    assert_eq!(f.client.withdraw_stake(&id, &m2), stake);
    assert_eq!(f.client.withdraw_stake(&id, &m3), stake - contribution);

    assert_eq!(f.token.balance(&f.contract_id), 0);
    for m in members {
        assert_eq!(f.token.balance(m), initial_bal);
    }
}

#[test]
fn worst_case_members_never_pay_any_round_all_recipients_claim_and_balances_reconcile() {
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

    // m0 receives first and never pays rounds 1, 2, 3.
    // m3 receives last and never pays rounds 0, 1, 2.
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
    let mut now = start_ts;

    for round in 0..4u32 {
        f.env.ledger().set_timestamp(now + 10);
        if round != 1 {
            f.client.contribute(&id, &m1);
            total_deposited += contribution;
        }
        if round != 2 {
            f.client.contribute(&id, &m2);
            total_deposited += contribution;
        }
        assert_circle_balance_invariant(&f, id);

        now += period_secs + grace_secs;
        f.env.ledger().set_timestamp(now);
        f.client.settle_round(&id);

        let recipient = members[round as usize];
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
        assert_eq!(f.client.get_member(&id, recipient).claimable, pot);
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    // Every recipient has claimable == full pot; defaulters have stake_left == 0 and missed == 3.
    for m in members {
        assert_eq!(f.client.get_member(&id, m).claimable, pot);
    }
    assert_eq!(f.client.get_member(&id, &m0).missed, 3);
    assert_eq!(f.client.get_member(&id, &m0).stake_left, 0);
    assert_eq!(f.client.get_member(&id, &m3).missed, 3);
    assert_eq!(f.client.get_member(&id, &m3).stake_left, 0);
    assert_eq!(f.client.get_member(&id, &m1).stake_left, stake);
    assert_eq!(f.client.get_member(&id, &m2).stake_left, stake);

    let mut total_claimed: i128 = 0;
    let mut total_withdrawn: i128 = 0;
    for m in members {
        total_claimed += f.client.claim_payout(&id, m);
        assert_circle_balance_invariant(&f, id);
        total_withdrawn += f.client.withdraw_stake(&id, m);
        assert_circle_balance_invariant(&f, id);
    }

    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::StakeAlreadyWithdrawn))
    );
    assert_eq!(
        f.client.try_claim_payout(&id, &m3),
        Err(Ok(AjoError::NothingToClaim))
    );

    assert_eq!(f.token.balance(&f.contract_id), 0);
    assert_eq!(total_deposited, total_claimed + total_withdrawn);
    for m in members {
        assert_eq!(f.token.balance(m), initial_bal);
    }
}

#[test]
fn full_thirty_member_circle_where_nobody_pays_completes_within_limits() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 1_000_000;
    let stake: i128 = i128::from(MAX_MEMBERS - 1) * contribution; // 29_000_000
    let pot: i128 = stake;
    let period_secs: u64 = 1_000;
    let grace_secs: u64 = 200;
    let initial_bal: i128 = 50_000_000;

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &MAX_MEMBERS,
        &contribution,
        &stake,
        &period_secs,
        &grace_secs,
    );

    let mut members = Vec::new(&f.env);
    let mut now: u64 = 10_000;
    f.env.ledger().set_timestamp(now);
    for _ in 0..MAX_MEMBERS {
        let m = mint_member(&f, initial_bal);
        f.client.join(&id, &m);
        members.push_back(m);
    }
    assert_eq!(f.client.get_circle(&id).status, Status::Active);

    // Nobody ever calls contribute across all 30 rounds; every settlement covers 29 members from stake.
    for round in 0..MAX_MEMBERS {
        now += period_secs + grace_secs;
        f.env.ledger().set_timestamp(now);
        f.client.settle_round(&id);

        let recipient = members.get(round).unwrap();
        assert_eq!(f.client.get_member(&id, &recipient).claimable, pot);
    }

    assert_eq!(f.client.get_circle(&id).status, Status::Completed);
    assert_circle_balance_invariant(&f, id);

    for i in 0..MAX_MEMBERS {
        let m = members.get(i).unwrap();
        let state = f.client.get_member(&id, &m);
        assert_eq!(state.missed, MAX_MEMBERS - 1);
        assert_eq!(state.stake_left, 0);
        assert_eq!(state.claimable, pot);

        assert_eq!(f.client.claim_payout(&id, &m), pot);
        assert_eq!(f.client.withdraw_stake(&id, &m), 0);
        assert_eq!(f.token.balance(&m), initial_bal);
    }

    assert_eq!(f.token.balance(&f.contract_id), 0);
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

    assert_eq!(
        f.client.try_contribute(&id, &m0),
        Err(Ok(AjoError::CircleNotActive))
    );

    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    assert_eq!(
        f.client.try_contribute(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    f.client.contribute(&id, &m1);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, m1);

    assert_eq!(
        f.client.try_contribute(&id, &m1),
        Err(Ok(AjoError::AlreadyPaid))
    );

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
    let stake: i128 = 10_000_000;

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &contribution, &stake, &1_000, &200);

    let m0 = mint_member(&f, 50_000_000);
    let m1 = mint_member(&f, 50_000_000);
    let outsider = mint_member(&f, 50_000_000);

    f.env.ledger().set_timestamp(1_000);
    f.client.join(&id, &m0);

    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::CircleNotCompleted))
    );

    f.client.join(&id, &m1);

    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::CircleNotCompleted))
    );

    // Complete both rounds (settling at each relative round_end).
    f.client.contribute(&id, &m1);
    f.env.ledger().set_timestamp(2_000);
    f.client.settle_round(&id);
    f.client.contribute(&id, &m0);
    f.env.ledger().set_timestamp(3_000);
    f.client.settle_round(&id);
    assert_eq!(f.client.get_circle(&id).status, Status::Completed);

    assert_eq!(
        f.client.try_withdraw_stake(&id, &outsider),
        Err(Ok(AjoError::NotMember))
    );

    let amount = f.client.withdraw_stake(&id, &m0);
    assert_eq!(amount, stake);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, m0);

    assert_eq!(
        f.client.try_withdraw_stake(&id, &m0),
        Err(Ok(AjoError::StakeAlreadyWithdrawn))
    );

    assert_eq!(f.client.withdraw_stake(&id, &m1), stake);
    assert_eq!(f.client.claim_payout(&id, &m0), contribution);
    assert_eq!(f.client.claim_payout(&id, &m1), contribution);
    assert_eq!(f.token.balance(&f.contract_id), 0);
}

#[test]
fn round_bounds_overflow_returns_arithmetic_overflow() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 10_000_000;

    // Case 1: round_start + period_secs overflows u64.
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

    // Advance by ~45 days so remaining TTL (~45 days) drops below the 60-day threshold.
    let forty_five_days = 45 * storage::DAY_IN_LEDGERS;
    f.env.ledger().set_sequence_number(100 + forty_five_days);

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

#[test]
fn write_after_45_days_keeps_entries_alive_and_extends_ttl() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let contribution: i128 = 10_000_000;
    let stake: i128 = 20_000_000;
    let period_secs: u64 = 45 * 86_400;
    let grace_secs: u64 = 86_400;
    let start_ts: u64 = 1_700_000_000;

    f.env.ledger().with_mut(|l| {
        l.sequence_number = 100;
        l.timestamp = start_ts;
    });

    let id = f.client.create_circle(
        &creator,
        &f.token_id,
        &3,
        &contribution,
        &stake,
        &period_secs,
        &grace_secs,
    );

    let m0 = mint_member(&f, 50_000_000);
    let m1 = mint_member(&f, 50_000_000);
    let m2 = mint_member(&f, 50_000_000);

    f.client.join(&id, &m0);
    f.client.join(&id, &m1);
    f.client.join(&id, &m2);

    // Advance ledger sequence by ~45 days (~777,600 ledgers) so ~45 days remain (< 60-day threshold).
    let forty_five_days_ledgers = 45 * storage::DAY_IN_LEDGERS;
    f.env.ledger().with_mut(|l| {
        l.sequence_number = 100 + forty_five_days_ledgers;
        l.timestamp = start_ts + period_secs + grace_secs;
    });

    // Entries still exist and have dropped below the 60-day threshold.
    f.env.as_contract(&f.contract_id, || {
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

    // Performing settle_round writes Circle and every unpaid/recipient MemberState, extending TTL to 90 days.
    f.client.settle_round(&id);

    let circle = f.client.get_circle(&id);
    assert_eq!(circle.current_round, 1);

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
    });
}

#[test]
fn extend_ttl_brings_open_circle_entries_back_to_ninety_day_target() {
    let f = setup();
    let creator = Address::generate(&f.env);
    let stake: i128 = 20_000_000;

    f.env.ledger().set_sequence_number(500);
    let id = f
        .client
        .create_circle(&creator, &f.token_id, &3, &10_000_000, &stake, &86_400, &3_600);
    let m0 = mint_member(&f, 50_000_000);
    f.client.join(&id, &m0);

    // Advance 50 days (leaves 40 days < 60-day threshold).
    f.env
        .ledger()
        .set_sequence_number(500 + 50 * storage::DAY_IN_LEDGERS);

    f.client.extend_ttl(&id);

    f.env.as_contract(&f.contract_id, || {
        assert_eq!(
            f.env.storage().instance().get_ttl(),
            90 * storage::DAY_IN_LEDGERS
        );
        assert_eq!(
            f.env.storage().persistent().get_ttl(&DataKey::Circle(id)),
            90 * storage::DAY_IN_LEDGERS
        );
        assert_eq!(
            f.env
                .storage()
                .persistent()
                .get_ttl(&DataKey::Member(id, m0.clone())),
            90 * storage::DAY_IN_LEDGERS
        );
    });
}

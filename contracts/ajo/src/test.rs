#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Events, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Event, IntoVal, TryFromVal, Val, Vec,
};

use crate::{
    storage, AjoContract, AjoContractClient, AjoError, Circle, CircleCreated, DataKey,
    MemberJoined, MemberLeft, MemberState, RoundInfo, Status,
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
    assert!(!f.client.has_paid(&999, &0, &member));

    let id = f
        .client
        .create_circle(&creator, &f.token_id, &2, &10_000_000, &10_000_000, &3_600, &0);
    assert!(!f.client.has_paid(&id, &0, &member));

    // Directly exercise storage::set_paid and verify has_paid reflects it.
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

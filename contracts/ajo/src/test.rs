#![cfg(test)]

use soroban_sdk::{testutils::Address as _, Address, Env, IntoVal, TryFromVal, Val, Vec};

use crate::{AjoContract, AjoError, Circle, DataKey, MemberState, RoundInfo, Status};

#[test]
fn contract_registers_in_test_env() {
    let env = Env::default();
    let contract_id = env.register(AjoContract, ());
    assert_ne!(contract_id, Address::generate(&env));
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
        creator: creator.clone(),
        token: token.clone(),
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
    let decoded_circle = Circle::try_from_val(&env, &circle_val).unwrap();
    assert_eq!(decoded_circle, circle);

    let member_state = MemberState {
        stake_left: 30_000_000,
        missed: 0,
        stake_withdrawn: false,
    };
    let member_val: Val = member_state.clone().into_val(&env);
    let decoded_member = MemberState::try_from_val(&env, &member_val).unwrap();
    assert_eq!(decoded_member, member_state);

    let round_info = RoundInfo {
        round: 0,
        recipient: member.clone(),
        start_time: 1_000,
        end_time: 87_400,
        paid_count: 1,
        can_settle: false,
    };
    let round_val: Val = round_info.clone().into_val(&env);
    let decoded_round = RoundInfo::try_from_val(&env, &round_val).unwrap();
    assert_eq!(decoded_round, round_info);

    let keys = [
        DataKey::NextId,
        DataKey::Circle(1),
        DataKey::Member(1, member.clone()),
        DataKey::Paid(1, 0, member),
    ];
    for key in keys {
        let key_val: Val = key.clone().into_val(&env);
        let decoded_key = DataKey::try_from_val(&env, &key_val).unwrap();
        assert_eq!(decoded_key, key);
    }

    assert_eq!(AjoError::InvalidMaxMembers as u32, 1);
    assert_eq!(AjoError::ArithmeticOverflow as u32, 16);
}

//! Persistent storage helpers and TTL extension utilities for the Ajo contract.

use soroban_sdk::{Address, Env, IntoVal, Val};

use crate::types::{AjoError, Circle, DataKey, MemberState, Status};

/// Approximate number of Stellar ledgers per day (~5s per ledger).
const DAY_IN_LEDGERS: u32 = 17_280;

/// Target persistent and instance TTL (~30 days).
pub const PERSISTENT_BUMP_AMOUNT: u32 = 30 * DAY_IN_LEDGERS;

/// Extend TTL whenever remaining lifetime drops below ~29 days.
pub const PERSISTENT_LIFETIME_THRESHOLD: u32 = PERSISTENT_BUMP_AMOUNT - DAY_IN_LEDGERS;

pub fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(PERSISTENT_LIFETIME_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
}

fn extend_persistent_if_exists(env: &Env, key: &DataKey) {
    let persistent = env.storage().persistent();
    if persistent.has(key) {
        persistent.extend_ttl(key, PERSISTENT_LIFETIME_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
    }
}

fn write_persistent<V: IntoVal<Env, Val>>(env: &Env, key: &DataKey, value: &V) {
    let persistent = env.storage().persistent();
    persistent.set(key, value);
    persistent.extend_ttl(key, PERSISTENT_LIFETIME_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
    extend_instance(env);
}

/// Extend TTL for a circle, every member entry, active-round paid flags, and the instance.
pub fn extend_circle_ttl(env: &Env, circle_id: u64, circle: &Circle) {
    extend_persistent_if_exists(env, &DataKey::Circle(circle_id));
    for member in circle.members.iter() {
        extend_persistent_if_exists(env, &DataKey::Member(circle_id, member.clone()));
        if circle.status == Status::Active {
            extend_persistent_if_exists(
                env,
                &DataKey::Paid(circle_id, circle.current_round, member),
            );
        }
    }
    extend_instance(env);
}

/// Return the total number of circles created so far.
pub fn circle_count(env: &Env) -> u64 {
    let next: u64 = env
        .storage()
        .persistent()
        .get(&DataKey::NextId)
        .unwrap_or(1);
    next.saturating_sub(1)
}

/// Allocate the next monotonic circle ID (starting at 1) and persist the counter.
pub fn next_circle_id(env: &Env) -> Result<u64, AjoError> {
    let key = DataKey::NextId;
    let current: u64 = env.storage().persistent().get(&key).unwrap_or(1);
    let next = current.checked_add(1).ok_or(AjoError::ArithmeticOverflow)?;
    write_persistent(env, &key, &next);
    Ok(current)
}

pub fn get_circle(env: &Env, circle_id: u64) -> Option<Circle> {
    env.storage().persistent().get(&DataKey::Circle(circle_id))
}

pub fn set_circle(env: &Env, circle_id: u64, circle: &Circle) {
    write_persistent(env, &DataKey::Circle(circle_id), circle);
}

pub fn get_member(env: &Env, circle_id: u64, member: &Address) -> Option<MemberState> {
    env.storage()
        .persistent()
        .get(&DataKey::Member(circle_id, member.clone()))
}

pub fn set_member(env: &Env, circle_id: u64, member: &Address, state: &MemberState) {
    write_persistent(env, &DataKey::Member(circle_id, member.clone()), state);
}

pub fn remove_member(env: &Env, circle_id: u64, member: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::Member(circle_id, member.clone()));
    extend_instance(env);
}

pub fn has_paid(env: &Env, circle_id: u64, round: u32, member: &Address) -> bool {
    env.storage()
        .persistent()
        .get(&DataKey::Paid(circle_id, round, member.clone()))
        .unwrap_or(false)
}

pub fn set_paid(env: &Env, circle_id: u64, round: u32, member: &Address) {
    write_persistent(env, &DataKey::Paid(circle_id, round, member.clone()), &true);
}

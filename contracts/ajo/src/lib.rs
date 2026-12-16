#![no_std]

pub mod storage;
pub mod types;

use soroban_sdk::{contract, contractimpl};

pub use types::{AjoError, Circle, DataKey, MemberState, RoundInfo, Status};

#[contract]
pub struct AjoContract;

#[contractimpl]
impl AjoContract {}

#[cfg(test)]
mod test;

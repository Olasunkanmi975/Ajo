use soroban_sdk::{contracterror, contracttype, Address, Vec};

/// Lifecycle state of a rotating savings circle.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Active = 1,
    Completed = 2,
}

/// Core configuration and runtime state for a single Ajo circle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Circle {
    pub creator: Address,
    pub token: Address,
    pub max_members: u32,
    /// Required contribution per member per round, in token base units.
    pub contribution: i128,
    /// Required collateral stake locked by each member up front.
    pub stake: i128,
    pub period_secs: u64,
    pub grace_secs: u64,
    pub status: Status,
    /// Join order equals payout order.
    pub members: Vec<Address>,
    /// Ledger timestamp when the final member joins and the circle activates.
    pub start_time: u64,
    /// 0-indexed active round number.
    pub current_round: u32,
}

/// Per-member collateral and default tracking within a circle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemberState {
    pub stake_left: i128,
    /// Number of missed rounds covered from this member's stake.
    pub missed: u32,
    pub stake_withdrawn: bool,
}

/// Read-only summary of the currently active round of a circle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundInfo {
    pub round: u32,
    pub recipient: Address,
    pub start_time: u64,
    pub end_time: u64,
    pub paid_count: u32,
    pub can_settle: bool,
}

/// Persistent storage keys for the Ajo contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    NextId,
    Circle(u64),
    Member(u64, Address),
    Paid(u64, u32, Address),
}

/// Typed contract errors returned by Ajo entrypoints.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AjoError {
    InvalidMaxMembers = 1,
    InvalidContribution = 2,
    InsufficientStake = 3,
    InvalidPeriod = 4,
    CircleNotFound = 5,
    CircleNotOpen = 6,
    CircleFull = 7,
    AlreadyMember = 8,
    NotMember = 9,
    CircleNotActive = 10,
    AlreadyPaid = 11,
    ContributionWindowClosed = 12,
    RoundNotSettleable = 13,
    CircleNotCompleted = 14,
    StakeAlreadyWithdrawn = 15,
    ArithmeticOverflow = 16,
}

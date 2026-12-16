use soroban_sdk::{contracterror, contractevent, contracttype, Address, Vec};

/// Maximum number of members allowed in a single circle.
pub const MAX_MEMBERS: u32 = 30;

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
    /// Required contribution per non-recipient member per round, in token base units.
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
    /// Ledger timestamp when the current round started (activation time or previous settle time).
    pub round_start: u64,
    /// 0-indexed active round number.
    pub current_round: u32,
}

/// Per-member collateral, default, and pull-payment tracking within a circle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemberState {
    pub stake_left: i128,
    /// Number of missed rounds covered from this member's stake.
    pub missed: u32,
    pub stake_withdrawn: bool,
    /// Unclaimed pot payout credited when this member's round settled.
    pub claimable: i128,
}

/// Read-only summary of the currently active round of a circle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundInfo {
    pub round: u32,
    pub recipient: Address,
    pub start_time: u64,
    pub end_time: u64,
    /// Count of non-recipient members who have paid for the current round.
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
    TooManyMembers = 17,
    RecipientDoesNotPay = 18,
    StakeUnderflow = 19,
    NothingToClaim = 20,
}

/// Emitted when a new circle is created.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CircleCreated {
    #[topic]
    pub circle_id: u64,
    pub creator: Address,
    pub token: Address,
    pub max_members: u32,
    pub contribution: i128,
    pub stake: i128,
    pub period_secs: u64,
    pub grace_secs: u64,
}

/// Emitted when a member joins an open circle (and whether joining activated it).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemberJoined {
    #[topic]
    pub circle_id: u64,
    #[topic]
    pub member: Address,
    pub member_count: u32,
    pub activated: bool,
    pub start_time: u64,
}

/// Emitted when a member leaves an open circle and receives their stake refund.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MemberLeft {
    #[topic]
    pub circle_id: u64,
    #[topic]
    pub member: Address,
    pub stake_refunded: i128,
    pub member_count: u32,
}

/// Emitted when a non-recipient member pays their contribution for the current round.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Contributed {
    #[topic]
    pub circle_id: u64,
    #[topic]
    pub round: u32,
    #[topic]
    pub member: Address,
    pub amount: i128,
}

/// Emitted when a round is settled and the full pot is credited to the round recipient.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundSettled {
    #[topic]
    pub circle_id: u64,
    #[topic]
    pub round: u32,
    pub recipient: Address,
    pub pot: i128,
    pub covered_from_stake: u32,
}

/// Emitted when a recipient claims their credited payout.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutClaimed {
    #[topic]
    pub circle_id: u64,
    #[topic]
    pub member: Address,
    pub amount: i128,
}

/// Emitted when a member withdraws their remaining stake after circle completion.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StakeWithdrawn {
    #[topic]
    pub circle_id: u64,
    #[topic]
    pub member: Address,
    pub amount: i128,
}

import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





/**
 * Core configuration and runtime state for a single Ajo circle.
 */
export interface Circle {
  /**
 * Required contribution per non-recipient member per round, in token base units.
 */
contribution: i128;
  creator: string;
  /**
 * 0-indexed active round number.
 */
current_round: u32;
  grace_secs: u64;
  max_members: u32;
  /**
 * Join order equals payout order.
 */
members: Array<string>;
  period_secs: u64;
  /**
 * Ledger timestamp when the current round started (activation time or previous settle time).
 */
round_start: u64;
  /**
 * Required collateral stake locked by each member up front.
 */
stake: i128;
  /**
 * Ledger timestamp when the final member joins and the circle activates.
 */
start_time: u64;
  status: Status;
  token: string;
}

/**
 * Lifecycle state of a rotating savings circle.
 */
export enum Status {
  Open = 0,
  Active = 1,
  Completed = 2,
}

/**
 * Typed contract errors returned by Ajo entrypoints.
 */
export const AjoError = {
  1: {message:"InvalidMaxMembers"},
  2: {message:"InvalidContribution"},
  3: {message:"InsufficientStake"},
  4: {message:"InvalidPeriod"},
  5: {message:"CircleNotFound"},
  6: {message:"CircleNotOpen"},
  7: {message:"CircleFull"},
  8: {message:"AlreadyMember"},
  9: {message:"NotMember"},
  10: {message:"CircleNotActive"},
  11: {message:"AlreadyPaid"},
  12: {message:"ContributionWindowClosed"},
  13: {message:"RoundNotSettleable"},
  14: {message:"CircleNotCompleted"},
  15: {message:"StakeAlreadyWithdrawn"},
  16: {message:"ArithmeticOverflow"},
  17: {message:"TooManyMembers"},
  18: {message:"RecipientDoesNotPay"},
  19: {message:"StakeUnderflow"},
  20: {message:"NothingToClaim"}
}


/**
 * Read-only summary of the currently active round of a circle.
 */
export interface RoundInfo {
  can_settle: boolean;
  end_time: u64;
  /**
 * Count of non-recipient members who have paid for the current round.
 */
paid_count: u32;
  recipient: string;
  round: u32;
  start_time: u64;
}



/**
 * Per-member collateral, default, and pull-payment tracking within a circle.
 */
export interface MemberState {
  /**
 * Unclaimed pot payout credited when this member's round settled.
 */
claimable: i128;
  /**
 * Number of missed rounds covered from this member's stake.
 */
missed: u32;
  stake_left: i128;
  stake_withdrawn: boolean;
}







export interface Client {
  /**
   * Construct and simulate a join transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Join an open circle by locking the required collateral stake.
   * Activates the circle and sets both `start_time` and `round_start` when full.
   */
  join: ({circle_id, member}: {circle_id: u64, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a leave transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Leave an open circle and receive a full refund of the locked stake.
   * Not allowed once the circle is `Active` or `Completed`.
   */
  leave: ({circle_id, member}: {circle_id: u64, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a has_paid transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return whether `member` has paid their contribution for `round` of `circle_id`.
   */
  has_paid: ({circle_id, round, member}: {circle_id: u64, round: u32, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a contribute transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pay the current round's contribution for a non-recipient member.
   * Rejects the current round's recipient, double payments, and late payments.
   */
  contribute: ({circle_id, member}: {circle_id: u64, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a extend_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Permissionlessly extend persistent TTL for the circle, every member entry,
   * active-round payment flags, and the contract instance.
   */
  extend_ttl: ({circle_id}: {circle_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_circle transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the stored state of a circle.
   */
  get_circle: ({circle_id}: {circle_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Circle>>>

  /**
   * Construct and simulate a get_member transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return a member's collateral, default, and claimable payout state within a circle.
   */
  get_member: ({circle_id, member}: {circle_id: u64, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<MemberState>>>

  /**
   * Construct and simulate a circle_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return the total number of circles created so far.
   */
  circle_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a claim_payout transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claim credited round payouts while the circle is `Active` or `Completed`.
   * Resets `claimable = 0` before transferring tokens.
   */
  claim_payout: ({circle_id, member}: {circle_id: u64, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a settle_round transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Permissionlessly settle the current round iff
   * `(all non-recipients paid && now >= round_end) || now >= grace_end`.
   * Covers unpaid non-recipients from their stake, credits `pot = contribution * (N - 1)`
   * to the recipient's `claimable` balance (pull payment), and advances the round
   * with a relative `round_start = now`.
   */
  settle_round: ({circle_id}: {circle_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a create_circle transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Create a new rotating savings circle in `Open` status.
   * Does not auto-join the creator.
   */
  create_circle: ({creator, token, max_members, contribution, stake, period_secs, grace_secs}: {creator: string, token: string, max_members: u32, contribution: i128, stake: i128, period_secs: u64, grace_secs: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a get_round_info transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Return summary information for the active round of a circle.
   */
  get_round_info: ({circle_id}: {circle_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<RoundInfo>>>

  /**
   * Construct and simulate a withdraw_stake transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Withdraw remaining collateral stake once the circle is `Completed`.
   * Can be called at most once per member.
   */
  withdraw_stake: ({circle_id, member}: {circle_id: u64, member: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAIpKb2luIGFuIG9wZW4gY2lyY2xlIGJ5IGxvY2tpbmcgdGhlIHJlcXVpcmVkIGNvbGxhdGVyYWwgc3Rha2UuCkFjdGl2YXRlcyB0aGUgY2lyY2xlIGFuZCBzZXRzIGJvdGggYHN0YXJ0X3RpbWVgIGFuZCBgcm91bmRfc3RhcnRgIHdoZW4gZnVsbC4AAAAAAARqb2luAAAAAgAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAAAAAAGbWVtYmVyAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAhBam9FcnJvcg==",
        "AAAAAAAAAHtMZWF2ZSBhbiBvcGVuIGNpcmNsZSBhbmQgcmVjZWl2ZSBhIGZ1bGwgcmVmdW5kIG9mIHRoZSBsb2NrZWQgc3Rha2UuCk5vdCBhbGxvd2VkIG9uY2UgdGhlIGNpcmNsZSBpcyBgQWN0aXZlYCBvciBgQ29tcGxldGVkYC4AAAAABWxlYXZlAAAAAAAAAgAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAAAAAAGbWVtYmVyAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAhBam9FcnJvcg==",
        "AAAAAAAAAE9SZXR1cm4gd2hldGhlciBgbWVtYmVyYCBoYXMgcGFpZCB0aGVpciBjb250cmlidXRpb24gZm9yIGByb3VuZGAgb2YgYGNpcmNsZV9pZGAuAAAAAAhoYXNfcGFpZAAAAAMAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAAAAAAABXJvdW5kAAAAAAAABAAAAAAAAAAGbWVtYmVyAAAAAAATAAAAAQAAAAE=",
        "AAAAAAAAAItQYXkgdGhlIGN1cnJlbnQgcm91bmQncyBjb250cmlidXRpb24gZm9yIGEgbm9uLXJlY2lwaWVudCBtZW1iZXIuClJlamVjdHMgdGhlIGN1cnJlbnQgcm91bmQncyByZWNpcGllbnQsIGRvdWJsZSBwYXltZW50cywgYW5kIGxhdGUgcGF5bWVudHMuAAAAAApjb250cmlidXRlAAAAAAACAAAAAAAAAAljaXJjbGVfaWQAAAAAAAAGAAAAAAAAAAZtZW1iZXIAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAACEFqb0Vycm9y",
        "AAAAAAAAAIFQZXJtaXNzaW9ubGVzc2x5IGV4dGVuZCBwZXJzaXN0ZW50IFRUTCBmb3IgdGhlIGNpcmNsZSwgZXZlcnkgbWVtYmVyIGVudHJ5LAphY3RpdmUtcm91bmQgcGF5bWVudCBmbGFncywgYW5kIHRoZSBjb250cmFjdCBpbnN0YW5jZS4AAAAAAAAKZXh0ZW5kX3R0bAAAAAAAAQAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAIQWpvRXJyb3I=",
        "AAAAAAAAACRSZXR1cm4gdGhlIHN0b3JlZCBzdGF0ZSBvZiBhIGNpcmNsZS4AAAAKZ2V0X2NpcmNsZQAAAAAAAQAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAEAAAPpAAAH0AAAAAZDaXJjbGUAAAAAB9AAAAAIQWpvRXJyb3I=",
        "AAAAAAAAAFJSZXR1cm4gYSBtZW1iZXIncyBjb2xsYXRlcmFsLCBkZWZhdWx0LCBhbmQgY2xhaW1hYmxlIHBheW91dCBzdGF0ZSB3aXRoaW4gYSBjaXJjbGUuAAAAAAAKZ2V0X21lbWJlcgAAAAAAAgAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAAAAAAGbWVtYmVyAAAAAAATAAAAAQAAA+kAAAfQAAAAC01lbWJlclN0YXRlAAAAB9AAAAAIQWpvRXJyb3I=",
        "AAAAAAAAADJSZXR1cm4gdGhlIHRvdGFsIG51bWJlciBvZiBjaXJjbGVzIGNyZWF0ZWQgc28gZmFyLgAAAAAADGNpcmNsZV9jb3VudAAAAAAAAAABAAAABg==",
        "AAAAAAAAAHxDbGFpbSBjcmVkaXRlZCByb3VuZCBwYXlvdXRzIHdoaWxlIHRoZSBjaXJjbGUgaXMgYEFjdGl2ZWAgb3IgYENvbXBsZXRlZGAuClJlc2V0cyBgY2xhaW1hYmxlID0gMGAgYmVmb3JlIHRyYW5zZmVycmluZyB0b2tlbnMuAAAADGNsYWltX3BheW91dAAAAAIAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAAAAAAABm1lbWJlcgAAAAAAEwAAAAEAAAPpAAAACwAAB9AAAAAIQWpvRXJyb3I=",
        "AAAAAAAAATtQZXJtaXNzaW9ubGVzc2x5IHNldHRsZSB0aGUgY3VycmVudCByb3VuZCBpZmYKYChhbGwgbm9uLXJlY2lwaWVudHMgcGFpZCAmJiBub3cgPj0gcm91bmRfZW5kKSB8fCBub3cgPj0gZ3JhY2VfZW5kYC4KQ292ZXJzIHVucGFpZCBub24tcmVjaXBpZW50cyBmcm9tIHRoZWlyIHN0YWtlLCBjcmVkaXRzIGBwb3QgPSBjb250cmlidXRpb24gKiAoTiAtIDEpYAp0byB0aGUgcmVjaXBpZW50J3MgYGNsYWltYWJsZWAgYmFsYW5jZSAocHVsbCBwYXltZW50KSwgYW5kIGFkdmFuY2VzIHRoZSByb3VuZAp3aXRoIGEgcmVsYXRpdmUgYHJvdW5kX3N0YXJ0ID0gbm93YC4AAAAADHNldHRsZV9yb3VuZAAAAAEAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAACEFqb0Vycm9y",
        "AAAAAAAAAFZDcmVhdGUgYSBuZXcgcm90YXRpbmcgc2F2aW5ncyBjaXJjbGUgaW4gYE9wZW5gIHN0YXR1cy4KRG9lcyBub3QgYXV0by1qb2luIHRoZSBjcmVhdG9yLgAAAAAADWNyZWF0ZV9jaXJjbGUAAAAAAAAHAAAAAAAAAAdjcmVhdG9yAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAALbWF4X21lbWJlcnMAAAAABAAAAAAAAAAMY29udHJpYnV0aW9uAAAACwAAAAAAAAAFc3Rha2UAAAAAAAALAAAAAAAAAAtwZXJpb2Rfc2VjcwAAAAAGAAAAAAAAAApncmFjZV9zZWNzAAAAAAAGAAAAAQAAA+kAAAAGAAAH0AAAAAhBam9FcnJvcg==",
        "AAAAAAAAADxSZXR1cm4gc3VtbWFyeSBpbmZvcm1hdGlvbiBmb3IgdGhlIGFjdGl2ZSByb3VuZCBvZiBhIGNpcmNsZS4AAAAOZ2V0X3JvdW5kX2luZm8AAAAAAAEAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAABAAAD6QAAB9AAAAAJUm91bmRJbmZvAAAAAAAH0AAAAAhBam9FcnJvcg==",
        "AAAAAAAAAGpXaXRoZHJhdyByZW1haW5pbmcgY29sbGF0ZXJhbCBzdGFrZSBvbmNlIHRoZSBjaXJjbGUgaXMgYENvbXBsZXRlZGAuCkNhbiBiZSBjYWxsZWQgYXQgbW9zdCBvbmNlIHBlciBtZW1iZXIuAAAAAAAOd2l0aGRyYXdfc3Rha2UAAAAAAAIAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAAAAAAABm1lbWJlcgAAAAAAEwAAAAEAAAPpAAAACwAAB9AAAAAIQWpvRXJyb3I=",
        "AAAAAQAAAD1Db3JlIGNvbmZpZ3VyYXRpb24gYW5kIHJ1bnRpbWUgc3RhdGUgZm9yIGEgc2luZ2xlIEFqbyBjaXJjbGUuAAAAAAAAAAAAAAZDaXJjbGUAAAAAAAwAAABOUmVxdWlyZWQgY29udHJpYnV0aW9uIHBlciBub24tcmVjaXBpZW50IG1lbWJlciBwZXIgcm91bmQsIGluIHRva2VuIGJhc2UgdW5pdHMuAAAAAAAMY29udHJpYnV0aW9uAAAACwAAAAAAAAAHY3JlYXRvcgAAAAATAAAAHjAtaW5kZXhlZCBhY3RpdmUgcm91bmQgbnVtYmVyLgAAAAAADWN1cnJlbnRfcm91bmQAAAAAAAAEAAAAAAAAAApncmFjZV9zZWNzAAAAAAAGAAAAAAAAAAttYXhfbWVtYmVycwAAAAAEAAAAH0pvaW4gb3JkZXIgZXF1YWxzIHBheW91dCBvcmRlci4AAAAAB21lbWJlcnMAAAAD6gAAABMAAAAAAAAAC3BlcmlvZF9zZWNzAAAAAAYAAABaTGVkZ2VyIHRpbWVzdGFtcCB3aGVuIHRoZSBjdXJyZW50IHJvdW5kIHN0YXJ0ZWQgKGFjdGl2YXRpb24gdGltZSBvciBwcmV2aW91cyBzZXR0bGUgdGltZSkuAAAAAAALcm91bmRfc3RhcnQAAAAABgAAADlSZXF1aXJlZCBjb2xsYXRlcmFsIHN0YWtlIGxvY2tlZCBieSBlYWNoIG1lbWJlciB1cCBmcm9udC4AAAAAAAAFc3Rha2UAAAAAAAALAAAARkxlZGdlciB0aW1lc3RhbXAgd2hlbiB0aGUgZmluYWwgbWVtYmVyIGpvaW5zIGFuZCB0aGUgY2lyY2xlIGFjdGl2YXRlcy4AAAAAAApzdGFydF90aW1lAAAAAAAGAAAAAAAAAAZzdGF0dXMAAAAAB9AAAAAGU3RhdHVzAAAAAAAAAAAABXRva2VuAAAAAAAAEw==",
        "AAAAAwAAAC1MaWZlY3ljbGUgc3RhdGUgb2YgYSByb3RhdGluZyBzYXZpbmdzIGNpcmNsZS4AAAAAAAAAAAAABlN0YXR1cwAAAAAAAwAAAAAAAAAET3BlbgAAAAAAAAAAAAAABkFjdGl2ZQAAAAAAAQAAAAAAAAAJQ29tcGxldGVkAAAAAAAAAg==",
        "AAAABAAAADJUeXBlZCBjb250cmFjdCBlcnJvcnMgcmV0dXJuZWQgYnkgQWpvIGVudHJ5cG9pbnRzLgAAAAAAAAAAAAhBam9FcnJvcgAAABQAAAAAAAAAEUludmFsaWRNYXhNZW1iZXJzAAAAAAAAAQAAAAAAAAATSW52YWxpZENvbnRyaWJ1dGlvbgAAAAACAAAAAAAAABFJbnN1ZmZpY2llbnRTdGFrZQAAAAAAAAMAAAAAAAAADUludmFsaWRQZXJpb2QAAAAAAAAEAAAAAAAAAA5DaXJjbGVOb3RGb3VuZAAAAAAABQAAAAAAAAANQ2lyY2xlTm90T3BlbgAAAAAAAAYAAAAAAAAACkNpcmNsZUZ1bGwAAAAAAAcAAAAAAAAADUFscmVhZHlNZW1iZXIAAAAAAAAIAAAAAAAAAAlOb3RNZW1iZXIAAAAAAAAJAAAAAAAAAA9DaXJjbGVOb3RBY3RpdmUAAAAACgAAAAAAAAALQWxyZWFkeVBhaWQAAAAACwAAAAAAAAAYQ29udHJpYnV0aW9uV2luZG93Q2xvc2VkAAAADAAAAAAAAAASUm91bmROb3RTZXR0bGVhYmxlAAAAAAANAAAAAAAAABJDaXJjbGVOb3RDb21wbGV0ZWQAAAAAAA4AAAAAAAAAFVN0YWtlQWxyZWFkeVdpdGhkcmF3bgAAAAAAAA8AAAAAAAAAEkFyaXRobWV0aWNPdmVyZmxvdwAAAAAAEAAAAAAAAAAOVG9vTWFueU1lbWJlcnMAAAAAABEAAAAAAAAAE1JlY2lwaWVudERvZXNOb3RQYXkAAAAAEgAAAAAAAAAOU3Rha2VVbmRlcmZsb3cAAAAAABMAAAAAAAAADk5vdGhpbmdUb0NsYWltAAAAAAAU",
        "AAAAAQAAADxSZWFkLW9ubHkgc3VtbWFyeSBvZiB0aGUgY3VycmVudGx5IGFjdGl2ZSByb3VuZCBvZiBhIGNpcmNsZS4AAAAAAAAACVJvdW5kSW5mbwAAAAAAAAYAAAAAAAAACmNhbl9zZXR0bGUAAAAAAAEAAAAAAAAACGVuZF90aW1lAAAABgAAAENDb3VudCBvZiBub24tcmVjaXBpZW50IG1lbWJlcnMgd2hvIGhhdmUgcGFpZCBmb3IgdGhlIGN1cnJlbnQgcm91bmQuAAAAAApwYWlkX2NvdW50AAAAAAAEAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAAAAAAVyb3VuZAAAAAAAAAQAAAAAAAAACnN0YXJ0X3RpbWUAAAAAAAY=",
        "AAAABQAAAExFbWl0dGVkIHdoZW4gYSBtZW1iZXIgbGVhdmVzIGFuIG9wZW4gY2lyY2xlIGFuZCByZWNlaXZlcyB0aGVpciBzdGFrZSByZWZ1bmQuAAAAAAAAAApNZW1iZXJMZWZ0AAAAAAABAAAAC21lbWJlcl9sZWZ0AAAAAAQAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAABAAAAAAAAAAZtZW1iZXIAAAAAABMAAAABAAAAAAAAAA5zdGFrZV9yZWZ1bmRlZAAAAAAACwAAAAAAAAAAAAAADG1lbWJlcl9jb3VudAAAAAQAAAAAAAAAAg==",
        "AAAAAQAAAEpQZXItbWVtYmVyIGNvbGxhdGVyYWwsIGRlZmF1bHQsIGFuZCBwdWxsLXBheW1lbnQgdHJhY2tpbmcgd2l0aGluIGEgY2lyY2xlLgAAAAAAAAAAAAtNZW1iZXJTdGF0ZQAAAAAEAAAAP1VuY2xhaW1lZCBwb3QgcGF5b3V0IGNyZWRpdGVkIHdoZW4gdGhpcyBtZW1iZXIncyByb3VuZCBzZXR0bGVkLgAAAAAJY2xhaW1hYmxlAAAAAAAACwAAADlOdW1iZXIgb2YgbWlzc2VkIHJvdW5kcyBjb3ZlcmVkIGZyb20gdGhpcyBtZW1iZXIncyBzdGFrZS4AAAAAAAAGbWlzc2VkAAAAAAAEAAAAAAAAAApzdGFrZV9sZWZ0AAAAAAALAAAAAAAAAA9zdGFrZV93aXRoZHJhd24AAAAAAQ==",
        "AAAABQAAAFJFbWl0dGVkIHdoZW4gYSBub24tcmVjaXBpZW50IG1lbWJlciBwYXlzIHRoZWlyIGNvbnRyaWJ1dGlvbiBmb3IgdGhlIGN1cnJlbnQgcm91bmQuAAAAAAAAAAAAC0NvbnRyaWJ1dGVkAAAAAAEAAAALY29udHJpYnV0ZWQAAAAABAAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAEAAAAAAAAABXJvdW5kAAAAAAAABAAAAAEAAAAAAAAABm1lbWJlcgAAAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAE5FbWl0dGVkIHdoZW4gYSBtZW1iZXIgam9pbnMgYW4gb3BlbiBjaXJjbGUgKGFuZCB3aGV0aGVyIGpvaW5pbmcgYWN0aXZhdGVkIGl0KS4AAAAAAAAAAAAMTWVtYmVySm9pbmVkAAAAAQAAAA1tZW1iZXJfam9pbmVkAAAAAAAABQAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAEAAAAAAAAABm1lbWJlcgAAAAAAEwAAAAEAAAAAAAAADG1lbWJlcl9jb3VudAAAAAQAAAAAAAAAAAAAAAlhY3RpdmF0ZWQAAAAAAAABAAAAAAAAAAAAAAAKc3RhcnRfdGltZQAAAAAABgAAAAAAAAAC",
        "AAAABQAAAFRFbWl0dGVkIHdoZW4gYSByb3VuZCBpcyBzZXR0bGVkIGFuZCB0aGUgZnVsbCBwb3QgaXMgY3JlZGl0ZWQgdG8gdGhlIHJvdW5kIHJlY2lwaWVudC4AAAAAAAAADFJvdW5kU2V0dGxlZAAAAAEAAAANcm91bmRfc2V0dGxlZAAAAAAAAAUAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAABAAAAAAAAAAVyb3VuZAAAAAAAAAQAAAABAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAAAAAAAAAAADcG90AAAAAAsAAAAAAAAAAAAAABJjb3ZlcmVkX2Zyb21fc3Rha2UAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAACVFbWl0dGVkIHdoZW4gYSBuZXcgY2lyY2xlIGlzIGNyZWF0ZWQuAAAAAAAAAAAAAA1DaXJjbGVDcmVhdGVkAAAAAAAAAQAAAA5jaXJjbGVfY3JlYXRlZAAAAAAACAAAAAAAAAAJY2lyY2xlX2lkAAAAAAAABgAAAAEAAAAAAAAAB2NyZWF0b3IAAAAAEwAAAAAAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAAAAAAC21heF9tZW1iZXJzAAAAAAQAAAAAAAAAAAAAAAxjb250cmlidXRpb24AAAALAAAAAAAAAAAAAAAFc3Rha2UAAAAAAAALAAAAAAAAAAAAAAALcGVyaW9kX3NlY3MAAAAABgAAAAAAAAAAAAAACmdyYWNlX3NlY3MAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAADZFbWl0dGVkIHdoZW4gYSByZWNpcGllbnQgY2xhaW1zIHRoZWlyIGNyZWRpdGVkIHBheW91dC4AAAAAAAAAAAANUGF5b3V0Q2xhaW1lZAAAAAAAAAEAAAAOcGF5b3V0X2NsYWltZWQAAAAAAAMAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAABAAAAAAAAAAZtZW1iZXIAAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAE5FbWl0dGVkIHdoZW4gYSBtZW1iZXIgd2l0aGRyYXdzIHRoZWlyIHJlbWFpbmluZyBzdGFrZSBhZnRlciBjaXJjbGUgY29tcGxldGlvbi4AAAAAAAAAAAAOU3Rha2VXaXRoZHJhd24AAAAAAAEAAAAPc3Rha2Vfd2l0aGRyYXduAAAAAAMAAAAAAAAACWNpcmNsZV9pZAAAAAAAAAYAAAABAAAAAAAAAAZtZW1iZXIAAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==" ]),
      options
    )
  }
  public readonly fromJSON = {
    join: this.txFromJSON<Result<void>>,
        leave: this.txFromJSON<Result<void>>,
        has_paid: this.txFromJSON<boolean>,
        contribute: this.txFromJSON<Result<void>>,
        extend_ttl: this.txFromJSON<Result<void>>,
        get_circle: this.txFromJSON<Result<Circle>>,
        get_member: this.txFromJSON<Result<MemberState>>,
        circle_count: this.txFromJSON<u64>,
        claim_payout: this.txFromJSON<Result<i128>>,
        settle_round: this.txFromJSON<Result<void>>,
        create_circle: this.txFromJSON<Result<u64>>,
        get_round_info: this.txFromJSON<Result<RoundInfo>>,
        withdraw_stake: this.txFromJSON<Result<i128>>
  }
}
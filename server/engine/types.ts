/** What the money rules work on. Every amount is a whole number of the currency's smallest unit. */

/**
 * Where an entry's money comes from:
 * daily = today's amount, extra = the whole month (a want that was waited for or urgent),
 * bill and trip = money already set aside, income = money in.
 */
export type Bucket = "daily" | "extra" | "bill" | "trip" | "income";

export interface Entry {
  /** Grows with every new entry, so it also says which entries came after a balance was given. */
  id: number;
  name: string;
  amount: number;
  day: string;
  bucket: Bucket;
  category: string;
  cash: boolean;
  /** Regular pay. It moves the plan to the next payday. */
  pay: boolean;
  billId: number | null;
  /** The due date this payment covers. */
  billDue: string | null;
  tripId: number | null;
}

export interface Bill {
  id: number;
  name: string;
  amount: number;
  /** Repeats every month from this day. */
  firstDue: string;
  kind: "bill" | "sub";
  paused: boolean;
  /** The day it was paused. Dates from then until it comes back are never owed. */
  pausedOn?: string;
  /** Dates that passed during earlier pauses. */
  skips?: string[];
  worried: boolean;
  /** The lower price it had before, when it went up. */
  was: number | null;
}

export interface Goal {
  id: number;
  name: string;
  target: number;
  /** Saved before PurseTalk and kept somewhere else, so it is not part of the balance. */
  elsewhere: number;
  /** Set aside inside this account. */
  aside: number;
}

export interface Trip {
  id: number;
  name: string;
  items: string;
  amount: number;
  closed: boolean;
}

export interface Money {
  today: string;
  /** The payday the user gave. It repeats every month. */
  payday: string;
  /** The last balance the user gave. Only entries written after it, for that day or later, change it. */
  balance: { amount: number; day: string; afterEntry: number };
  /** Current entries only: no deleted ones, and the newest version of each. */
  entries: Entry[];
  bills: Bill[];
  goals: Goal[];
  trips: Trip[];
}

export type RequestStatus = "open" | "waiting" | "taken" | "part" | "urgent" | "dropped" | "kept";
export type Action = "take" | "part" | "wait" | "urgent" | "drop" | "keep";

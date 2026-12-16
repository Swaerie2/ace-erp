// No imports on purpose: the admin notice mapping compares against these sentences.

export const PAID_WITH = ["CASH", "CARD", "EFT"] as const;
export type PaidWith = (typeof PAID_WITH)[number];
export const PAID_WITH_WORDS: Record<PaidWith, string> = {
  CASH: "Cash",
  CARD: "Card",
  EFT: "EFT (bank transfer)",
};

export const EXPENSE_SOURCES = ["MANUAL", "MONTHLY"] as const;
export type ExpenseSourceValue = (typeof EXPENSE_SOURCES)[number];
export const EXPENSE_SOURCE_WORDS: Record<ExpenseSourceValue, string> = {
  MANUAL: "Logged by hand",
  MONTHLY: "Monthly expense",
};

/** What each audit action about an expense means, for the trail on its page. */
export const EXPENSE_TRAIL_WORDS: Record<string, string> = {
  "expense.created": "Logged",
  "expense.generated": "Added by a monthly expense",
  "expense.edited": "Changed",
  "expense.voided": "Voided",
  "expense.slip_added": "Slip added",
  "expense.slip_replaced": "Slip replaced",
};

/** Field names in an edit audit line, in plain words. */
export const EXPENSE_FIELD_WORDS: Record<string, string> = {
  categoryId: "category",
  amountCents: "amount",
  spentOn: "date",
  supplier: "supplier",
  paidWith: "paid with",
  litresMilli: "litres",
  note: "note",
};

/** Sentences the app compares against (to choose a fixed notice code) as well as shows. */
export const EXPENSE_MESSAGES = {
  expenseNotFound: "That expense could not be found.",
  categoryNotFound: "Choose a category.",
  categoryOff: "That category is switched off. Choose another one.",
  amountRule: "Enter an amount above R0.00 and at most R1,000,000.00.",
  dateRule: "Enter a real date.",
  futureDate: "The date cannot be in the future.",
  tooFarBack: "The date can be at most 60 days ago.",
  fixDateRule: "When you fix an entry, the date can only stay as it was or become today.",
  supplierRule: "Enter the supplier (up to 120 characters).",
  paidWithRule: "Choose how it was paid.",
  litresRule: "Enter the litres, for example 45.5 (up to 2,000 litres).",
  litresNeeded: "Enter how many litres.",
  noteRule: "Keep the note to 500 characters.",
  slipNeeded: "A slip photo is needed for this category.",
  slipReasonNeeded: "There is no slip, so type the reason in the note.",
  slipNotSaved: "The slip photo could not be saved. Try again.",
  voided: "This expense is voided and cannot be changed.",
  reasonNeeded: "Give a reason (up to 200 characters).",
  categoryNameRule: "Enter a name (up to 60 characters).",
  categoryNameTaken: "A switched on category already has that name.",
  monthlyNotFound: "That monthly expense could not be found.",
  monthlyNameRule: "Enter a name (up to 80 characters).",
  dayRule: "Choose a day from 1 to 28.",
  monthRule: "Choose a month.",
  startRule: "The first month must be within 12 months of this month.",
  endRule: "The last month cannot be before the first month.",
  endBeforeAdded: "The last month cannot be before a month that has already been added.",
  startLocked: "The first month cannot change once a month has been added.",
  monthlyOff: "This monthly expense is switched off and cannot be changed.",
} as const;

export type ExpenseMessageKey = keyof typeof EXPENSE_MESSAGES;

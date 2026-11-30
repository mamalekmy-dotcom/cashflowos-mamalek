// 👉 THIS FILE IS YOURS TO EDIT — the Head of HR's lines. The maths lives in lib/hr-head.ts.
//
//   WHEN       — any line below is crossed (checked every morning at 9am)
//   LOOK AT    — leave requests and the leave calendar, everyone's annual leave left
//   SUGGEST    — ONE recommendation a day, the most urgent first
//   ASK BEFORE — everything. Approve = a task + a draft message. It never sends.
//   ALSO       — a Telegram notice on every new leave application (lib/hr/leave-notify.ts)

export const HR_HEAD = {
  key: 'hr-head',
  emoji: '🧑‍💼',
  name: 'HR',

  // Look this many days ahead for clashes (2+ off in one department on a day).
  clashAheadDays: 30,
  // A leave request left waiting this many days.
  waitDays: 2,
  // From this month on, warn about people with lots of annual leave still left.
  yearEndFromMonth: 10,
  // "Lots left" = at least this many days.
  yearEndLeftDays: 4,

  taskDueDays: 2,
}

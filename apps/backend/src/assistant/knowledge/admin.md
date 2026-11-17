## For administrators

The Admin area (#/admin) has these tabs: Overview, Users, Workers, Ops, Candidates, Collect a VIN, Tools, Activity, Search history, Spend, Settings and Layout.

- **Users** (#/admin/users): create accounts, change roles, disable an account. A disabled account or a changed role takes effect within seconds everywhere. Only a super administrator may create, change or promote a super administrator, and only a super administrator may delete anything.
- **Workers** (#/admin/workers): the background jobs that collect auction data (Copart, IAAI, myauto.ge), their schedules (off by default) and the job list. A job is pending, running, succeeded, failed or cancelled; a failed job is retried a few times before it stops.
- **Ops** (#/admin/ops): the training monitor of the forecasting methods, forecast outcomes, and the platform status page.
- **Candidates** (#/admin/discovery): cars found at auctions that match the sourcing criteria.
- **Spend** (#/admin/spend): money spent on paid sources (CarFax, APIAuctions, AI assessments) this month against the global and per-user monthly caps. A source that reached its cap refuses further paid calls.
- **Settings** (#/admin/settings): spend caps and sourcing criteria. **Layout** (#/admin/layout): which modules the Car page shows.
- **Activity** and **Search history**: who looked up what.
- **The assistant's own spend**: every question, every data read and every answer of the assistant is recorded with its cost. There is a daily limit for the whole platform and one per user; when one is reached the assistant says so and stops until the next day (Georgian time). Administrators see the cost of each answer.
- What the assistant adds for an administrator: an overview of users (by role and state, without names or e-mail addresses), recent jobs and worker statistics, and spend on paid sources plus the assistant's own usage. Platform status is for super administrators.

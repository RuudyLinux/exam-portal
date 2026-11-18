# Prisma — migrations and hand-written SQL

`schema.prisma` is the source of truth for everything Prisma can express.

Three things it **cannot** express, which live in hand-written SQL inside the
generated migration folders:

1. **`uq_one_active_session`** — a partial unique index
   (`ON exam_sessions(student_id) WHERE status = 'IN_PROGRESS'`). This is what
   enforces "one live attempt per student" in the database rather than in
   application logic, so a double-click or a two-tab race cannot route around it.
2. **Append-only grants** — `REVOKE UPDATE, DELETE` on `audit_logs`,
   `response_events` and `security_events` from the application role. An audit
   trail the application can rewrite is not an audit trail.
3. **Question validation trigger** (Phase 2) and the **full-text `tsvector`
   column** (Phase 2).

## Workflow

```bash
# create a migration after editing schema.prisma
pnpm db:migrate --name describe_the_change

# apply pending migrations (production / Docker boot)
pnpm db:deploy
```

When a migration needs hand-written SQL, create it without applying first, then
edit it:

```bash
pnpm --filter @exam/api exec prisma migrate dev --create-only --name whatever
# edit prisma/migrations/<ts>_whatever/migration.sql, then:
pnpm db:deploy
```

**Do not** run `prisma migrate reset` against a server holding real exam data.
It drops the database. There is no undo, and `exam_papers` cannot be regenerated —
a student's paper is the record of what they were asked.

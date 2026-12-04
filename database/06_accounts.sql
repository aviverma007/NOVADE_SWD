/* NOVADE_SWD - several Novade accounts: the audit log keeps the user's name (users live in the main database). */
SET QUOTED_IDENTIFIER ON;
GO
IF COL_LENGTH('nv.audit_log', 'user_name') IS NULL ALTER TABLE nv.audit_log ADD user_name NVARCHAR(200) NULL;
GO

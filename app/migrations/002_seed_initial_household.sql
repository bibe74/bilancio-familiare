SET XACT_ABORT ON;

IF NOT EXISTS (SELECT 1 FROM dbo.Members WHERE Name = N'Utente')
    INSERT INTO dbo.Members (Name) VALUES (N'Utente');

IF NOT EXISTS (SELECT 1 FROM dbo.Members WHERE Name = N'Chiara')
    INSERT INTO dbo.Members (Name) VALUES (N'Chiara');

IF NOT EXISTS (SELECT 1 FROM dbo.Members WHERE Name = N'Daniele')
    INSERT INTO dbo.Members (Name) VALUES (N'Daniele');

IF NOT EXISTS (SELECT 1 FROM dbo.Accounts WHERE Name = N'ING Direct - Cointestato')
    INSERT INTO dbo.Accounts (Name, BankName)
    VALUES (N'ING Direct - Cointestato', N'ING Direct');

IF NOT EXISTS (SELECT 1 FROM dbo.Accounts WHERE Name = N'Fineco - Consulenza')
    INSERT INTO dbo.Accounts (Name, BankName)
    VALUES (N'Fineco - Consulenza', N'Fineco');

IF NOT EXISTS (SELECT 1 FROM dbo.Accounts WHERE Name = N'IsyBank - Daniele')
    INSERT INTO dbo.Accounts (Name, BankName)
    VALUES (N'IsyBank - Daniele', N'IsyBank');

INSERT INTO dbo.AccountHolders (AccountId, MemberId, IsPrimaryHolder)
SELECT account.AccountId, member.MemberId,
       CASE WHEN member.Name = N'Utente' THEN 1 ELSE 0 END
FROM dbo.Accounts AS account
CROSS JOIN dbo.Members AS member
WHERE (
    (account.Name = N'ING Direct - Cointestato'
        AND member.Name IN (N'Utente', N'Chiara'))
    OR (account.Name = N'Fineco - Consulenza'
        AND member.Name = N'Utente')
    OR (account.Name = N'IsyBank - Daniele'
        AND member.Name = N'Daniele')
)
AND NOT EXISTS (
    SELECT 1
    FROM dbo.AccountHolders AS holder
    WHERE holder.AccountId = account.AccountId
        AND holder.MemberId = member.MemberId
);

SET XACT_ABORT ON;

ALTER TABLE dbo.StatementImports
ADD FileSha256 char(64) NULL;

GO

CREATE UNIQUE INDEX UX_StatementImports_Account_FileSha256
    ON dbo.StatementImports (AccountId, FileSha256)
    WHERE FileSha256 IS NOT NULL;

ALTER TABLE dbo.StatementImportRows
DROP CONSTRAINT CK_StatementImportRows_Status;

ALTER TABLE dbo.StatementImportRows
ALTER COLUMN Status varchar(20) NOT NULL;

ALTER TABLE dbo.StatementImportRows
ADD CONSTRAINT CK_StatementImportRows_Status
    CHECK (Status IN ('Pending', 'NeedsReview', 'DuplicateAccepted', 'Excluded', 'Imported'));

CREATE INDEX IX_Movements_StatementDuplicateLookup
    ON dbo.Movements (AccountId, TransactionDate, Direction, Amount)
    INCLUDE (Description);

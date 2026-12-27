SET XACT_ABORT ON;

CREATE TABLE dbo.StatementImports (
    StatementImportId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_StatementImports PRIMARY KEY,
    AccountId int NOT NULL,
    BankName varchar(20) NOT NULL,
    OriginalFileName nvarchar(255) NOT NULL,
    PageCount int NOT NULL,
    Status varchar(20) NOT NULL
        CONSTRAINT DF_StatementImports_Status DEFAULT ('PendingReview'),
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_StatementImports_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    ConfirmedAtUtc datetime2(0) NULL,
    CONSTRAINT FK_StatementImports_Accounts
        FOREIGN KEY (AccountId) REFERENCES dbo.Accounts (AccountId),
    CONSTRAINT CK_StatementImports_BankName
        CHECK (BankName IN ('ING', 'Fineco')),
    CONSTRAINT CK_StatementImports_PageCount
        CHECK (PageCount > 0),
    CONSTRAINT CK_StatementImports_Status
        CHECK (Status IN ('PendingReview', 'Confirmed')),
    CONSTRAINT CK_StatementImports_Confirmation
        CHECK (
          (Status = 'PendingReview' AND ConfirmedAtUtc IS NULL)
          OR (Status = 'Confirmed' AND ConfirmedAtUtc IS NOT NULL)
        )
);

CREATE TABLE dbo.StatementImportRows (
    StatementImportRowId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_StatementImportRows PRIMARY KEY,
    StatementImportId bigint NOT NULL,
    RowNumber int NOT NULL,
    PageNumber int NOT NULL,
    OriginalTransactionDateText nvarchar(30) NOT NULL,
    OriginalDirection varchar(7) NOT NULL,
    OriginalAmountText nvarchar(50) NOT NULL,
    OriginalDescription nvarchar(500) NOT NULL,
    TransactionDate date NOT NULL,
    Direction varchar(7) NOT NULL,
    Amount decimal(19, 2) NOT NULL,
    Description nvarchar(500) NOT NULL,
    Status varchar(10) NOT NULL
        CONSTRAINT DF_StatementImportRows_Status DEFAULT ('Pending'),
    MovementId bigint NULL,
    CONSTRAINT FK_StatementImportRows_StatementImports
        FOREIGN KEY (StatementImportId)
        REFERENCES dbo.StatementImports (StatementImportId),
    CONSTRAINT FK_StatementImportRows_Movements
        FOREIGN KEY (MovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT UQ_StatementImportRows_Import_Row
        UNIQUE (StatementImportId, RowNumber),
    CONSTRAINT CK_StatementImportRows_PageNumber
        CHECK (PageNumber > 0),
    CONSTRAINT CK_StatementImportRows_OriginalDirection
        CHECK (OriginalDirection IN ('Income', 'Expense')),
    CONSTRAINT CK_StatementImportRows_Direction
        CHECK (Direction IN ('Income', 'Expense')),
    CONSTRAINT CK_StatementImportRows_Amount
        CHECK (Amount > 0),
    CONSTRAINT CK_StatementImportRows_Status
        CHECK (Status IN ('Pending', 'Excluded', 'Imported')),
    CONSTRAINT CK_StatementImportRows_Movement
        CHECK (
          (Status = 'Imported' AND MovementId IS NOT NULL)
          OR (Status <> 'Imported' AND MovementId IS NULL)
        )
);

CREATE INDEX IX_StatementImportRows_Import_Row
    ON dbo.StatementImportRows (StatementImportId, RowNumber)
    INCLUDE (Status, MovementId);

CREATE UNIQUE INDEX UX_StatementImportRows_Movement
    ON dbo.StatementImportRows (MovementId)
    WHERE MovementId IS NOT NULL;

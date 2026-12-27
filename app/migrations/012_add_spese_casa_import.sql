SET XACT_ABORT ON;

INSERT INTO dbo.PaymentMethods (Name)
SELECT paymentMethod.Name
FROM (VALUES
    (N'Bonifico Fineco'),
    (N'Bonifico ING Direct'),
    (N'Bonifico Intesa SanPaolo'),
    (N'Bitcoin'),
    (N'Conto Arancio'),
    (N'Carta di credito ING'),
    (N'Conto corrente Arancio'),
    (N'Conto corrente Fineco'),
    (N'Conto corrente Intesa SanPaolo'),
    (N'Carta di debito ING Alberto'),
    (N'Carta di debito ING Chiara'),
    (N'Carta di debito Fineco'),
    (N'Carta di debito Intesa SanPaolo'),
    (N'Carta di debito prepagata ING'),
    (N'F24 da ING Direct'),
    (N'Google Pay'),
    (N'Investimenti ING'),
    (N'Investimenti Poste Italiane'),
    (N'Libretti postali'),
    (N'PostePay Evolution'),
    (N'Addebito diretto SEPA'),
    (N'F24 da Fineco'),
    (N'Bonifico IsyBank')
) AS paymentMethod (Name)
WHERE NOT EXISTS (
    SELECT 1
    FROM dbo.PaymentMethods AS existing
    WHERE existing.Name = paymentMethod.Name
);

GO

CREATE TABLE dbo.SpreadsheetImports (
    SpreadsheetImportId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_SpreadsheetImports PRIMARY KEY,
    OriginalFileName nvarchar(255) NOT NULL,
    FileSha256 char(64) NOT NULL,
    Status varchar(20) NOT NULL
        CONSTRAINT DF_SpreadsheetImports_Status DEFAULT ('PendingReview'),
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_SpreadsheetImports_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    ConfirmedAtUtc datetime2(0) NULL,
    CONSTRAINT CK_SpreadsheetImports_Status
        CHECK (Status IN ('PendingReview', 'Confirmed')),
    CONSTRAINT CK_SpreadsheetImports_Confirmation
        CHECK (
          (Status = 'PendingReview' AND ConfirmedAtUtc IS NULL)
          OR (Status = 'Confirmed' AND ConfirmedAtUtc IS NOT NULL)
        )
);

CREATE UNIQUE INDEX UX_SpreadsheetImports_FileSha256
    ON dbo.SpreadsheetImports (FileSha256);

CREATE TABLE dbo.SpreadsheetImportRows (
    SpreadsheetImportRowId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_SpreadsheetImportRows PRIMARY KEY,
    SpreadsheetImportId bigint NOT NULL,
    RowNumber int NOT NULL,
    OriginalValuesJson nvarchar(max) NOT NULL,
    TransactionDate date NULL,
    Description nvarchar(500) NULL,
    IsTransfer bit NOT NULL
        CONSTRAINT DF_SpreadsheetImportRows_IsTransfer DEFAULT (0),
    ExpenseAmount decimal(19, 2) NULL,
    IncomeAmount decimal(19, 2) NULL,
    ExpensePaymentMethodId int NULL,
    IncomePaymentMethodId int NULL,
    ExpensePaymentMethodName nvarchar(80) NULL,
    IncomePaymentMethodName nvarchar(80) NULL,
    ExpenseAccountName nvarchar(120) NULL,
    IncomeAccountName nvarchar(120) NULL,
    MacroCategory nvarchar(100) NULL,
    CategoryName nvarchar(100) NULL,
    SubcategoryName nvarchar(100) NULL,
    Status varchar(20) NOT NULL
        CONSTRAINT DF_SpreadsheetImportRows_Status DEFAULT ('Pending'),
    ReviewMessage nvarchar(500) NULL,
    ExpenseMovementId bigint NULL,
    IncomeMovementId bigint NULL,
    CONSTRAINT FK_SpreadsheetImportRows_Imports
        FOREIGN KEY (SpreadsheetImportId)
        REFERENCES dbo.SpreadsheetImports (SpreadsheetImportId),
    CONSTRAINT FK_SpreadsheetImportRows_ExpensePaymentMethods
        FOREIGN KEY (ExpensePaymentMethodId)
        REFERENCES dbo.PaymentMethods (PaymentMethodId),
    CONSTRAINT FK_SpreadsheetImportRows_IncomePaymentMethods
        FOREIGN KEY (IncomePaymentMethodId)
        REFERENCES dbo.PaymentMethods (PaymentMethodId),
    CONSTRAINT FK_SpreadsheetImportRows_ExpenseMovements
        FOREIGN KEY (ExpenseMovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT FK_SpreadsheetImportRows_IncomeMovements
        FOREIGN KEY (IncomeMovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT UQ_SpreadsheetImportRows_Import_Row
        UNIQUE (SpreadsheetImportId, RowNumber),
    CONSTRAINT CK_SpreadsheetImportRows_Status
        CHECK (Status IN ('Pending', 'NeedsReview', 'DuplicateAccepted', 'Excluded', 'Imported')),
    CONSTRAINT CK_SpreadsheetImportRows_Amounts
        CHECK (
            (ExpenseAmount IS NULL OR ExpenseAmount > 0)
            AND (IncomeAmount IS NULL OR IncomeAmount > 0)
        ),
    CONSTRAINT CK_SpreadsheetImportRows_Transfer
        CHECK (
            IsTransfer = 0
            OR (ExpenseAmount IS NOT NULL AND IncomeAmount IS NOT NULL)
        ),
    CONSTRAINT CK_SpreadsheetImportRows_Movements
        CHECK (
            (Status = 'Imported'
                AND (ExpenseMovementId IS NOT NULL OR IncomeMovementId IS NOT NULL))
            OR (Status <> 'Imported'
                AND ExpenseMovementId IS NULL
                AND IncomeMovementId IS NULL)
        )
);

CREATE INDEX IX_SpreadsheetImportRows_Import_Row
    ON dbo.SpreadsheetImportRows (SpreadsheetImportId, RowNumber)
    INCLUDE (Status, ExpenseMovementId, IncomeMovementId);

CREATE UNIQUE INDEX UX_SpreadsheetImportRows_ExpenseMovement
    ON dbo.SpreadsheetImportRows (ExpenseMovementId)
    WHERE ExpenseMovementId IS NOT NULL;

CREATE UNIQUE INDEX UX_SpreadsheetImportRows_IncomeMovement
    ON dbo.SpreadsheetImportRows (IncomeMovementId)
    WHERE IncomeMovementId IS NOT NULL;

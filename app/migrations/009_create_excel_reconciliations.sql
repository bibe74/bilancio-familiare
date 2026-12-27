SET XACT_ABORT ON;

CREATE TABLE dbo.ExcelReconciliations (
    ExcelReconciliationId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_ExcelReconciliations PRIMARY KEY,
    AccountId int NOT NULL,
    OriginalFileName nvarchar(255) NOT NULL,
    Status varchar(20) NOT NULL
        CONSTRAINT DF_ExcelReconciliations_Status DEFAULT ('MappingRequired'),
    WorkbookSheetsJson nvarchar(max) NULL,
    ColumnMappingJson nvarchar(max) NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_ExcelReconciliations_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    ConfirmedAtUtc datetime2(0) NULL,
    CONSTRAINT FK_ExcelReconciliations_Accounts
        FOREIGN KEY (AccountId) REFERENCES dbo.Accounts (AccountId),
    CONSTRAINT CK_ExcelReconciliations_Status
        CHECK (Status IN ('MappingRequired', 'PendingReview', 'Confirmed')),
    CONSTRAINT CK_ExcelReconciliations_State
        CHECK (
            (Status = 'MappingRequired'
                AND WorkbookSheetsJson IS NOT NULL
                AND ColumnMappingJson IS NULL
                AND ConfirmedAtUtc IS NULL)
            OR
            (Status = 'PendingReview'
                AND WorkbookSheetsJson IS NULL
                AND ColumnMappingJson IS NOT NULL
                AND ConfirmedAtUtc IS NULL)
            OR
            (Status = 'Confirmed'
                AND WorkbookSheetsJson IS NULL
                AND ColumnMappingJson IS NOT NULL
                AND ConfirmedAtUtc IS NOT NULL)
        )
);

CREATE TABLE dbo.ExcelReconciliationRows (
    ExcelReconciliationRowId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_ExcelReconciliationRows PRIMARY KEY,
    ExcelReconciliationId bigint NOT NULL,
    RowNumber int NOT NULL,
    OriginalValuesJson nvarchar(max) NOT NULL,
    TransactionDate date NULL,
    Direction varchar(7) NULL,
    Amount decimal(19, 2) NULL,
    Description nvarchar(500) NULL,
    Status varchar(20) NOT NULL
        CONSTRAINT DF_ExcelReconciliationRows_Status DEFAULT ('NeedsReview'),
    MovementId bigint NULL,
    CONSTRAINT FK_ExcelReconciliationRows_Reconciliations
        FOREIGN KEY (ExcelReconciliationId)
        REFERENCES dbo.ExcelReconciliations (ExcelReconciliationId),
    CONSTRAINT FK_ExcelReconciliationRows_Movements
        FOREIGN KEY (MovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT UQ_ExcelReconciliationRows_Reconciliation_Row
        UNIQUE (ExcelReconciliationId, RowNumber),
    CONSTRAINT CK_ExcelReconciliationRows_Status
        CHECK (Status IN ('NeedsReview', 'InvalidData', 'Matched', 'NoMatch', 'Excluded')),
    CONSTRAINT CK_ExcelReconciliationRows_MappedValues
        CHECK (
            (Status IN ('InvalidData', 'Excluded'))
            OR
            (TransactionDate IS NOT NULL
                AND Direction IS NOT NULL
                AND Direction IN ('Income', 'Expense')
                AND Amount IS NOT NULL
                AND Amount > 0
                AND Description IS NOT NULL
                AND LEN(Description) > 0)
        ),
    CONSTRAINT CK_ExcelReconciliationRows_Movement
        CHECK (
            (Status = 'Matched' AND MovementId IS NOT NULL)
            OR (Status <> 'Matched' AND MovementId IS NULL)
        )
);

CREATE INDEX IX_ExcelReconciliationRows_Reconciliation_Row
    ON dbo.ExcelReconciliationRows (ExcelReconciliationId, RowNumber)
    INCLUDE (TransactionDate, Direction, Amount, Status, MovementId);

CREATE UNIQUE INDEX UX_ExcelReconciliationRows_Movement
    ON dbo.ExcelReconciliationRows (MovementId)
    WHERE MovementId IS NOT NULL;

CREATE INDEX IX_Movements_ExcelReconciliationLookup
    ON dbo.Movements (AccountId, TransactionDate, Direction, Amount)
    INCLUDE (Description);

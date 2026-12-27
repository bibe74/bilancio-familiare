SET XACT_ABORT ON;

CREATE TABLE dbo.FinanceScopes (
    ScopeId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_FinanceScopes PRIMARY KEY,
    ScopeKey nvarchar(40) NOT NULL
        CONSTRAINT UQ_FinanceScopes_ScopeKey UNIQUE,
    Name nvarchar(100) NOT NULL,
    IsActive bit NOT NULL
        CONSTRAINT DF_FinanceScopes_IsActive DEFAULT (1)
);

INSERT INTO dbo.FinanceScopes (ScopeKey, Name)
SELECT scope.ScopeKey, scope.Name
FROM (VALUES
    (N'Household', N'Familiare'),
    (N'Consulting', N'Consulenza informatica'),
    (N'ChiaraWork', N'Lavoro di Chiara'),
    (N'Daniele', N'Spese di Daniele')
) AS scope (ScopeKey, Name)
WHERE NOT EXISTS (
    SELECT 1
    FROM dbo.FinanceScopes AS existing
    WHERE existing.ScopeKey = scope.ScopeKey
);

CREATE TABLE dbo.Movements (
    MovementId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_Movements PRIMARY KEY,
    AccountId int NOT NULL,
    TransactionDate date NOT NULL,
    Direction varchar(7) NOT NULL,
    Amount decimal(19, 2) NOT NULL,
    Description nvarchar(500) NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_Movements_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    UpdatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_Movements_UpdatedAtUtc DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_Movements_Accounts
        FOREIGN KEY (AccountId) REFERENCES dbo.Accounts (AccountId),
    CONSTRAINT CK_Movements_Direction
        CHECK (Direction IN ('Income', 'Expense')),
    CONSTRAINT CK_Movements_Amount
        CHECK (Amount > 0)
);

CREATE TABLE dbo.MovementAllocations (
    AllocationId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_MovementAllocations PRIMARY KEY,
    MovementId bigint NOT NULL,
    CategoryId int NOT NULL,
    MemberId int NULL,
    ScopeId int NOT NULL,
    Amount decimal(19, 2) NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_MovementAllocations_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_MovementAllocations_Movements
        FOREIGN KEY (MovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT FK_MovementAllocations_Categories
        FOREIGN KEY (CategoryId) REFERENCES dbo.Categories (CategoryId),
    CONSTRAINT FK_MovementAllocations_Members
        FOREIGN KEY (MemberId) REFERENCES dbo.Members (MemberId),
    CONSTRAINT FK_MovementAllocations_FinanceScopes
        FOREIGN KEY (ScopeId) REFERENCES dbo.FinanceScopes (ScopeId),
    CONSTRAINT CK_MovementAllocations_Amount
        CHECK (Amount > 0)
);

CREATE INDEX IX_Movements_Account_TransactionDate
    ON dbo.Movements (AccountId, TransactionDate DESC)
    INCLUDE (Direction, Amount, Description);

CREATE INDEX IX_MovementAllocations_MovementId
    ON dbo.MovementAllocations (MovementId)
    INCLUDE (CategoryId, MemberId, ScopeId, Amount);

GO

CREATE VIEW dbo.v_MovementAllocationStatus
AS
SELECT
    movement.MovementId,
    movement.Amount,
    COALESCE(
        SUM(allocation.Amount),
        CONVERT(decimal(38, 2), 0)
    ) AS AllocatedAmount,
    movement.Amount - COALESCE(
        SUM(allocation.Amount),
        CONVERT(decimal(38, 2), 0)
    ) AS RemainingAmount,
    CONVERT(bit, CASE
        WHEN movement.Amount = COALESCE(SUM(allocation.Amount), 0) THEN 1
        ELSE 0
    END) AS IsFullyAllocated
FROM dbo.Movements AS movement
LEFT JOIN dbo.MovementAllocations AS allocation
    ON allocation.MovementId = movement.MovementId
GROUP BY movement.MovementId, movement.Amount;
GO

CREATE TRIGGER dbo.TR_MovementAllocations_CategoryDirection
ON dbo.MovementAllocations
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (
        SELECT 1
        FROM inserted AS allocation
        INNER JOIN dbo.Movements AS movement
            ON movement.MovementId = allocation.MovementId
        INNER JOIN dbo.Categories AS category
            ON category.CategoryId = allocation.CategoryId
        WHERE movement.Direction <> category.Direction
    )
    BEGIN
        THROW 51001, 'Allocation category direction must match movement direction.', 1;
    END;
END;
GO

CREATE TRIGGER dbo.TR_Movements_CategoryDirection
ON dbo.Movements
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF UPDATE(Direction) AND EXISTS (
        SELECT 1
        FROM inserted AS movement
        INNER JOIN dbo.MovementAllocations AS allocation
            ON allocation.MovementId = movement.MovementId
        INNER JOIN dbo.Categories AS category
            ON category.CategoryId = allocation.CategoryId
        WHERE movement.Direction <> category.Direction
    )
    BEGIN
        THROW 51002, 'Movement direction must match its allocation categories.', 1;
    END;
END;
GO

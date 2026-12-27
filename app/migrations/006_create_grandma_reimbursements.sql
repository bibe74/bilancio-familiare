SET XACT_ABORT ON;

CREATE TABLE dbo.Grandmothers (
    GrandmotherId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_Grandmothers PRIMARY KEY,
    PartyKey nvarchar(40) NOT NULL
        CONSTRAINT UQ_Grandmothers_PartyKey UNIQUE,
    Name nvarchar(100) NOT NULL
        CONSTRAINT UQ_Grandmothers_Name UNIQUE,
    IsActive bit NOT NULL
        CONSTRAINT DF_Grandmothers_IsActive DEFAULT (1)
);

INSERT INTO dbo.Grandmothers (PartyKey, Name)
SELECT party.PartyKey, party.Name
FROM (VALUES
    (N'UserMother', N'Mia madre'),
    (N'ChiaraMother', N'Madre di Chiara')
) AS party (PartyKey, Name)
WHERE NOT EXISTS (
    SELECT 1
    FROM dbo.Grandmothers AS existing
    WHERE existing.PartyKey = party.PartyKey
);

CREATE TABLE dbo.GrandmaAdvances (
    AdvanceId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_GrandmaAdvances PRIMARY KEY,
    MovementId bigint NOT NULL,
    GrandmotherId int NOT NULL,
    Amount decimal(19, 2) NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_GrandmaAdvances_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_GrandmaAdvances_Movements
        FOREIGN KEY (MovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT FK_GrandmaAdvances_Grandmothers
        FOREIGN KEY (GrandmotherId) REFERENCES dbo.Grandmothers (GrandmotherId),
    CONSTRAINT CK_GrandmaAdvances_Amount
        CHECK (Amount > 0)
);

CREATE TABLE dbo.GrandmaRefunds (
    RefundId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_GrandmaRefunds PRIMARY KEY,
    MovementId bigint NOT NULL
        CONSTRAINT UQ_GrandmaRefunds_Movement UNIQUE,
    GrandmotherId int NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_GrandmaRefunds_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_GrandmaRefunds_Movements
        FOREIGN KEY (MovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT FK_GrandmaRefunds_Grandmothers
        FOREIGN KEY (GrandmotherId) REFERENCES dbo.Grandmothers (GrandmotherId)
);

CREATE TABLE dbo.GrandmaRefundAllocations (
    RefundAllocationId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_GrandmaRefundAllocations PRIMARY KEY,
    RefundId bigint NOT NULL,
    AdvanceId bigint NOT NULL,
    Amount decimal(19, 2) NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_GrandmaRefundAllocations_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_GrandmaRefundAllocations_GrandmaRefunds
        FOREIGN KEY (RefundId) REFERENCES dbo.GrandmaRefunds (RefundId),
    CONSTRAINT FK_GrandmaRefundAllocations_GrandmaAdvances
        FOREIGN KEY (AdvanceId) REFERENCES dbo.GrandmaAdvances (AdvanceId),
    CONSTRAINT UQ_GrandmaRefundAllocations_Refund_Advance
        UNIQUE (RefundId, AdvanceId),
    CONSTRAINT CK_GrandmaRefundAllocations_Amount
        CHECK (Amount > 0)
);

CREATE INDEX IX_GrandmaAdvances_GrandmotherId
    ON dbo.GrandmaAdvances (GrandmotherId, MovementId)
    INCLUDE (Amount);

CREATE INDEX IX_GrandmaRefundAllocations_AdvanceId
    ON dbo.GrandmaRefundAllocations (AdvanceId, RefundId)
    INCLUDE (Amount);

GO

CREATE VIEW dbo.v_GrandmaAdvanceBalances
AS
SELECT
    advance.AdvanceId,
    advance.MovementId,
    advance.GrandmotherId,
    grandmother.Name AS GrandmotherName,
    advance.Amount AS AdvanceAmount,
    COALESCE(
        SUM(allocation.Amount),
        CONVERT(decimal(38, 2), 0)
    ) AS ReimbursedAmount,
    advance.Amount - COALESCE(
        SUM(allocation.Amount),
        CONVERT(decimal(38, 2), 0)
    ) AS RemainingAmount,
    CONVERT(bit, CASE
        WHEN advance.Amount = COALESCE(SUM(allocation.Amount), 0) THEN 1
        ELSE 0
    END) AS IsFullyReimbursed
FROM dbo.GrandmaAdvances AS advance
INNER JOIN dbo.Grandmothers AS grandmother
    ON grandmother.GrandmotherId = advance.GrandmotherId
LEFT JOIN dbo.GrandmaRefundAllocations AS allocation
    ON allocation.AdvanceId = advance.AdvanceId
GROUP BY
    advance.AdvanceId,
    advance.MovementId,
    advance.GrandmotherId,
    grandmother.Name,
    advance.Amount;
GO

CREATE VIEW dbo.v_GrandmaRefundAllocationStatus
AS
SELECT
    refund.RefundId,
    refund.MovementId,
    refund.GrandmotherId,
    grandmother.Name AS GrandmotherName,
    movement.Amount AS RefundAmount,
    COALESCE(
        SUM(allocation.Amount),
        CONVERT(decimal(38, 2), 0)
    ) AS AllocatedAmount,
    movement.Amount - COALESCE(
        SUM(allocation.Amount),
        CONVERT(decimal(38, 2), 0)
    ) AS RemainingAmount
FROM dbo.GrandmaRefunds AS refund
INNER JOIN dbo.Grandmothers AS grandmother
    ON grandmother.GrandmotherId = refund.GrandmotherId
INNER JOIN dbo.Movements AS movement
    ON movement.MovementId = refund.MovementId
LEFT JOIN dbo.GrandmaRefundAllocations AS allocation
    ON allocation.RefundId = refund.RefundId
GROUP BY
    refund.RefundId,
    refund.MovementId,
    refund.GrandmotherId,
    grandmother.Name,
    movement.Amount;
GO

CREATE TRIGGER dbo.TR_GrandmaAdvances_ValidateMovements
ON dbo.GrandmaAdvances
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (
        SELECT 1
        FROM inserted AS advance
        INNER JOIN dbo.Movements AS movement
            ON movement.MovementId = advance.MovementId
        LEFT JOIN dbo.InternalTransfers AS transfer
            ON transfer.ExpenseMovementId = movement.MovementId
            OR transfer.IncomeMovementId = movement.MovementId
        WHERE movement.Direction <> 'Expense'
           OR transfer.TransferId IS NOT NULL
    )
    BEGIN
        THROW 51005, 'Grandma advances must refer to non-transfer expense movements.', 1;
    END;

    IF EXISTS (
        SELECT 1
        FROM dbo.GrandmaAdvances AS advance
        INNER JOIN (
            SELECT DISTINCT MovementId FROM inserted
        ) AS affected
            ON affected.MovementId = advance.MovementId
        INNER JOIN dbo.Movements AS movement
            ON movement.MovementId = advance.MovementId
        GROUP BY movement.MovementId, movement.Amount
        HAVING SUM(advance.Amount) > movement.Amount
    )
    BEGIN
        THROW 51006, 'Grandma advances cannot exceed their expense movement.', 1;
    END;

    IF EXISTS (
        SELECT 1
        FROM inserted AS advance
        INNER JOIN (
            SELECT AdvanceId, SUM(Amount) AS ReimbursedAmount
            FROM dbo.GrandmaRefundAllocations
            GROUP BY AdvanceId
        ) AS reimbursed
            ON reimbursed.AdvanceId = advance.AdvanceId
        WHERE reimbursed.ReimbursedAmount > advance.Amount
    )
    BEGIN
        THROW 51007, 'An advance cannot be reimbursed for more than its amount.', 1;
    END;
END;
GO

CREATE TRIGGER dbo.TR_GrandmaRefunds_ValidateMovements
ON dbo.GrandmaRefunds
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (
        SELECT 1
        FROM inserted AS refund
        INNER JOIN dbo.Movements AS movement
            ON movement.MovementId = refund.MovementId
        LEFT JOIN dbo.InternalTransfers AS transfer
            ON transfer.ExpenseMovementId = movement.MovementId
            OR transfer.IncomeMovementId = movement.MovementId
        WHERE movement.Direction <> 'Income'
           OR transfer.TransferId IS NOT NULL
    )
    BEGIN
        THROW 51008, 'Grandma refunds must refer to non-transfer income movements.', 1;
    END;

    IF EXISTS (
        SELECT 1
        FROM inserted AS refund
        INNER JOIN dbo.GrandmaRefundAllocations AS allocation
            ON allocation.RefundId = refund.RefundId
        INNER JOIN dbo.GrandmaAdvances AS advance
            ON advance.AdvanceId = allocation.AdvanceId
        WHERE advance.GrandmotherId <> refund.GrandmotherId
    )
    BEGIN
        THROW 51009, 'A grandma refund can only cover advances for the same grandmother.', 1;
    END;

    IF EXISTS (
        SELECT 1
        FROM dbo.GrandmaRefunds AS refund
        INNER JOIN (
            SELECT DISTINCT RefundId FROM inserted
        ) AS affected
            ON affected.RefundId = refund.RefundId
        INNER JOIN dbo.Movements AS movement
            ON movement.MovementId = refund.MovementId
        INNER JOIN dbo.GrandmaRefundAllocations AS allocation
            ON allocation.RefundId = refund.RefundId
        GROUP BY refund.RefundId, movement.Amount
        HAVING SUM(allocation.Amount) > movement.Amount
    )
    BEGIN
        THROW 51010, 'Refund allocations cannot exceed their bank movement.', 1;
    END;
END;
GO

CREATE TRIGGER dbo.TR_GrandmaRefundAllocations_ValidateBalances
ON dbo.GrandmaRefundAllocations
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (
        SELECT 1
        FROM inserted AS allocation
        INNER JOIN dbo.GrandmaRefunds AS refund
            ON refund.RefundId = allocation.RefundId
        INNER JOIN dbo.GrandmaAdvances AS advance
            ON advance.AdvanceId = allocation.AdvanceId
        WHERE refund.GrandmotherId <> advance.GrandmotherId
    )
    BEGIN
        THROW 51011, 'Refund allocations must match the advance grandmother.', 1;
    END;

    IF EXISTS (
        SELECT 1
        FROM dbo.GrandmaAdvances AS advance
        INNER JOIN (
            SELECT DISTINCT AdvanceId FROM inserted
        ) AS affected
            ON affected.AdvanceId = advance.AdvanceId
        INNER JOIN dbo.GrandmaRefundAllocations AS allocation
            ON allocation.AdvanceId = advance.AdvanceId
        GROUP BY advance.AdvanceId, advance.Amount
        HAVING SUM(allocation.Amount) > advance.Amount
    )
    BEGIN
        THROW 51012, 'An advance cannot be reimbursed for more than its amount.', 1;
    END;

    IF EXISTS (
        SELECT 1
        FROM dbo.GrandmaRefunds AS refund
        INNER JOIN (
            SELECT DISTINCT RefundId FROM inserted
        ) AS affected
            ON affected.RefundId = refund.RefundId
        INNER JOIN dbo.Movements AS movement
            ON movement.MovementId = refund.MovementId
        INNER JOIN dbo.GrandmaRefundAllocations AS allocation
            ON allocation.RefundId = refund.RefundId
        GROUP BY refund.RefundId, movement.Amount
        HAVING SUM(allocation.Amount) > movement.Amount
    )
    BEGIN
        THROW 51013, 'Refund allocations cannot exceed their bank movement.', 1;
    END;
END;
GO

CREATE TRIGGER dbo.TR_Movements_GrandmaAmounts
ON dbo.Movements
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF UPDATE(Direction) AND EXISTS (
        SELECT 1
        FROM inserted AS movement
        WHERE (movement.Direction <> 'Expense' AND EXISTS (
            SELECT 1 FROM dbo.GrandmaAdvances AS advance
            WHERE advance.MovementId = movement.MovementId
        ))
        OR (movement.Direction <> 'Income' AND EXISTS (
            SELECT 1 FROM dbo.GrandmaRefunds AS refund
            WHERE refund.MovementId = movement.MovementId
        ))
    )
    BEGIN
        THROW 51014, 'Movement direction must match its grandma record.', 1;
    END;

    IF UPDATE(Amount) AND EXISTS (
        SELECT 1
        FROM inserted AS movement
        WHERE movement.Amount < COALESCE((
            SELECT SUM(advance.Amount)
            FROM dbo.GrandmaAdvances AS advance
            WHERE advance.MovementId = movement.MovementId
        ), 0)
        OR movement.Amount < COALESCE((
            SELECT SUM(allocation.Amount)
            FROM dbo.GrandmaRefunds AS refund
            INNER JOIN dbo.GrandmaRefundAllocations AS allocation
                ON allocation.RefundId = refund.RefundId
            WHERE refund.MovementId = movement.MovementId
        ), 0)
    )
    BEGIN
        THROW 51015, 'Movement amount cannot be lower than its grandma allocations.', 1;
    END;
END;
GO

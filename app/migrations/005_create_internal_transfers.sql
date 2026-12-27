SET XACT_ABORT ON;

CREATE TABLE dbo.InternalTransfers (
    TransferId bigint IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_InternalTransfers PRIMARY KEY,
    ExpenseMovementId bigint NOT NULL
        CONSTRAINT UQ_InternalTransfers_ExpenseMovement UNIQUE,
    IncomeMovementId bigint NOT NULL
        CONSTRAINT UQ_InternalTransfers_IncomeMovement UNIQUE,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_InternalTransfers_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_InternalTransfers_DifferentMovements
        CHECK (ExpenseMovementId <> IncomeMovementId),
    CONSTRAINT FK_InternalTransfers_ExpenseMovement
        FOREIGN KEY (ExpenseMovementId) REFERENCES dbo.Movements (MovementId),
    CONSTRAINT FK_InternalTransfers_IncomeMovement
        FOREIGN KEY (IncomeMovementId) REFERENCES dbo.Movements (MovementId)
);

GO

CREATE VIEW dbo.v_BudgetMovements
AS
SELECT movement.*
FROM dbo.Movements AS movement
WHERE NOT EXISTS (
    SELECT 1
    FROM dbo.InternalTransfers AS transfer
    WHERE transfer.ExpenseMovementId = movement.MovementId
       OR transfer.IncomeMovementId = movement.MovementId
);
GO

CREATE TRIGGER dbo.TR_InternalTransfers_ValidateMovements
ON dbo.InternalTransfers
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (
        SELECT 1
        FROM inserted AS transfer
        INNER JOIN dbo.Movements AS expense
            ON expense.MovementId = transfer.ExpenseMovementId
        INNER JOIN dbo.Accounts AS expenseAccount
            ON expenseAccount.AccountId = expense.AccountId
        INNER JOIN dbo.Movements AS income
            ON income.MovementId = transfer.IncomeMovementId
        INNER JOIN dbo.Accounts AS incomeAccount
            ON incomeAccount.AccountId = income.AccountId
        WHERE expense.Direction <> 'Expense'
           OR income.Direction <> 'Income'
           OR expense.AccountId = income.AccountId
           OR expenseAccount.CurrencyCode <> incomeAccount.CurrencyCode
    )
    BEGIN
        THROW 51003, 'Internal transfers need opposite directions and different same-currency accounts.', 1;
    END;
END;
GO

CREATE TRIGGER dbo.TR_Movements_TransferDirection
ON dbo.Movements
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF UPDATE(Direction) AND EXISTS (
        SELECT 1
        FROM inserted AS movement
        INNER JOIN dbo.InternalTransfers AS transfer
            ON transfer.ExpenseMovementId = movement.MovementId
            OR transfer.IncomeMovementId = movement.MovementId
        WHERE (transfer.ExpenseMovementId = movement.MovementId
                AND movement.Direction <> 'Expense')
           OR (transfer.IncomeMovementId = movement.MovementId
                AND movement.Direction <> 'Income')
    )
    BEGIN
        THROW 51004, 'Movement direction must match its internal transfer role.', 1;
    END;
END;
GO

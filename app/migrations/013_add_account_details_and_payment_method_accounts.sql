SET XACT_ABORT ON;

ALTER TABLE dbo.Accounts
ADD OpeningBalance decimal(19, 2) NOT NULL
    CONSTRAINT DF_Accounts_OpeningBalance DEFAULT (0);

ALTER TABLE dbo.PaymentMethods
ADD AccountId int NULL;

GO

ALTER TABLE dbo.PaymentMethods
ADD CONSTRAINT FK_PaymentMethods_Accounts
    FOREIGN KEY (AccountId) REFERENCES dbo.Accounts (AccountId);

CREATE INDEX IX_PaymentMethods_AccountId
    ON dbo.PaymentMethods (AccountId)
    INCLUDE (Name, IsActive);

GO

CREATE OR ALTER TRIGGER dbo.TR_InternalTransfers_ValidateMovements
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
        LEFT JOIN dbo.PaymentMethods AS expenseMethod
            ON expenseMethod.PaymentMethodId = expense.PaymentMethodId
        INNER JOIN dbo.Movements AS income
            ON income.MovementId = transfer.IncomeMovementId
        INNER JOIN dbo.Accounts AS incomeAccount
            ON incomeAccount.AccountId = income.AccountId
        LEFT JOIN dbo.PaymentMethods AS incomeMethod
            ON incomeMethod.PaymentMethodId = income.PaymentMethodId
        WHERE expense.Direction <> 'Expense'
           OR income.Direction <> 'Income'
           OR (
                expense.AccountId <> income.AccountId
                AND expenseAccount.CurrencyCode <> incomeAccount.CurrencyCode
           )
           OR (
                expense.AccountId = income.AccountId
                AND (
                    expense.PaymentMethodId IS NULL
                    OR income.PaymentMethodId IS NULL
                    OR expense.PaymentMethodId = income.PaymentMethodId
                    OR expenseMethod.AccountId IS NULL
                    OR incomeMethod.AccountId IS NULL
                    OR expenseMethod.AccountId <> expense.AccountId
                    OR incomeMethod.AccountId <> income.AccountId
                )
           )
    )
    BEGIN
        THROW 51003, 'Internal transfers need opposite directions and either different same-currency accounts or two distinct payment methods referencing the shared account.', 1;
    END;
END;
GO

CREATE OR ALTER TRIGGER dbo.TR_PaymentMethods_ProtectSameAccountTransfers
ON dbo.PaymentMethods
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF UPDATE(AccountId) AND EXISTS (
        SELECT 1
        FROM inserted AS paymentMethod
        INNER JOIN dbo.Movements AS movement
            ON movement.PaymentMethodId = paymentMethod.PaymentMethodId
        INNER JOIN dbo.InternalTransfers AS transfer
            ON transfer.ExpenseMovementId = movement.MovementId
            OR transfer.IncomeMovementId = movement.MovementId
        INNER JOIN dbo.Movements AS expense
            ON expense.MovementId = transfer.ExpenseMovementId
        INNER JOIN dbo.Movements AS income
            ON income.MovementId = transfer.IncomeMovementId
        WHERE expense.AccountId = income.AccountId
          AND (
              paymentMethod.AccountId IS NULL
              OR paymentMethod.AccountId <> expense.AccountId
          )
    )
    BEGIN
        THROW 51005, 'Payment method account cannot change while used by a same-account internal transfer.', 1;
    END;
END;
GO

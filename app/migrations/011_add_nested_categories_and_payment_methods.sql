SET XACT_ABORT ON;

ALTER TABLE dbo.Categories
ADD ParentCategoryId int NULL;

GO

ALTER TABLE dbo.Categories
ADD CONSTRAINT FK_Categories_Parent_Categories
    FOREIGN KEY (ParentCategoryId) REFERENCES dbo.Categories (CategoryId),
    CONSTRAINT CK_Categories_NotSelfParent
    CHECK (ParentCategoryId IS NULL OR ParentCategoryId <> CategoryId);

ALTER TABLE dbo.Categories
DROP CONSTRAINT UQ_Categories_Name_Direction;

CREATE UNIQUE INDEX UX_Categories_Parent_Name_Direction
    ON dbo.Categories (ParentCategoryId, Name, Direction)
    WHERE ParentCategoryId IS NOT NULL;

CREATE UNIQUE INDEX UX_Categories_Root_Name_Direction
    ON dbo.Categories (Name, Direction)
    WHERE ParentCategoryId IS NULL;

CREATE TABLE dbo.PaymentMethods (
    PaymentMethodId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_PaymentMethods PRIMARY KEY,
    Name nvarchar(80) NOT NULL
        CONSTRAINT UQ_PaymentMethods_Name UNIQUE,
    IsActive bit NOT NULL
        CONSTRAINT DF_PaymentMethods_IsActive DEFAULT (1)
);

INSERT INTO dbo.PaymentMethods (Name)
SELECT paymentMethod.Name
FROM (VALUES
    (N'PayPal'),
    (N'Saldo PayPal'),
    (N'Satispay'),
    (N'Saldo Satispay'),
    (N'Saldo Amazon'),
    (N'Contanti')
) AS paymentMethod (Name)
WHERE NOT EXISTS (
    SELECT 1
    FROM dbo.PaymentMethods AS existing
    WHERE existing.Name = paymentMethod.Name
);

GO

ALTER TABLE dbo.Movements
ADD PaymentMethodId int NULL;

GO

ALTER TABLE dbo.Movements
ADD CONSTRAINT FK_Movements_PaymentMethods
    FOREIGN KEY (PaymentMethodId) REFERENCES dbo.PaymentMethods (PaymentMethodId);

ALTER TABLE dbo.StatementImportRows
ADD CategoryId int NULL,
    PaymentMethodId int NULL;

GO

ALTER TABLE dbo.StatementImportRows
ADD CONSTRAINT FK_StatementImportRows_Categories
    FOREIGN KEY (CategoryId) REFERENCES dbo.Categories (CategoryId),
    CONSTRAINT FK_StatementImportRows_PaymentMethods
    FOREIGN KEY (PaymentMethodId) REFERENCES dbo.PaymentMethods (PaymentMethodId);


SET XACT_ABORT ON;

CREATE TABLE dbo.Members (
    MemberId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_Members PRIMARY KEY,
    Name nvarchar(100) NOT NULL
        CONSTRAINT UQ_Members_Name UNIQUE
);

CREATE TABLE dbo.Accounts (
    AccountId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_Accounts PRIMARY KEY,
    Name nvarchar(120) NOT NULL
        CONSTRAINT UQ_Accounts_Name UNIQUE,
    BankName nvarchar(80) NOT NULL,
    CurrencyCode char(3) NOT NULL
        CONSTRAINT DF_Accounts_CurrencyCode DEFAULT ('EUR'),
    IsActive bit NOT NULL
        CONSTRAINT DF_Accounts_IsActive DEFAULT (1)
);

CREATE TABLE dbo.AccountHolders (
    AccountId int NOT NULL,
    MemberId int NOT NULL,
    IsPrimaryHolder bit NOT NULL
        CONSTRAINT DF_AccountHolders_IsPrimaryHolder DEFAULT (0),
    CONSTRAINT PK_AccountHolders PRIMARY KEY (AccountId, MemberId),
    CONSTRAINT FK_AccountHolders_Accounts
        FOREIGN KEY (AccountId) REFERENCES dbo.Accounts (AccountId),
    CONSTRAINT FK_AccountHolders_Members
        FOREIGN KEY (MemberId) REFERENCES dbo.Members (MemberId)
);

CREATE TABLE dbo.Categories (
    CategoryId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_Categories PRIMARY KEY,
    Name nvarchar(100) NOT NULL,
    Direction varchar(7) NOT NULL,
    IsActive bit NOT NULL
        CONSTRAINT DF_Categories_IsActive DEFAULT (1),
    CONSTRAINT CK_Categories_Direction
        CHECK (Direction IN ('Income', 'Expense')),
    CONSTRAINT UQ_Categories_Name_Direction UNIQUE (Name, Direction)
);

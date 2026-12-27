SET XACT_ABORT ON;

CREATE TABLE dbo.AppUsers (
    UserId int IDENTITY(1, 1) NOT NULL
        CONSTRAINT PK_AppUsers PRIMARY KEY,
    Username nvarchar(128) NOT NULL
        CONSTRAINT UQ_AppUsers_Username UNIQUE,
    PasswordHash nvarchar(512) NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_AppUsers_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    UpdatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_AppUsers_UpdatedAtUtc DEFAULT (SYSUTCDATETIME())
);

CREATE TABLE dbo.AuthSessions (
    SessionIdHash char(64) NOT NULL
        CONSTRAINT PK_AuthSessions PRIMARY KEY,
    UserId int NOT NULL,
    CreatedAtUtc datetime2(0) NOT NULL
        CONSTRAINT DF_AuthSessions_CreatedAtUtc DEFAULT (SYSUTCDATETIME()),
    ExpiresAtUtc datetime2(0) NOT NULL,
    RevokedAtUtc datetime2(0) NULL,
    CONSTRAINT FK_AuthSessions_AppUsers
        FOREIGN KEY (UserId) REFERENCES dbo.AppUsers (UserId)
);

CREATE INDEX IX_AuthSessions_UserId_ExpiresAtUtc
    ON dbo.AuthSessions (UserId, ExpiresAtUtc);

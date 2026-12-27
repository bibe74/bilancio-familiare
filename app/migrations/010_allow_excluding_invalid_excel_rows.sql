SET XACT_ABORT ON;

ALTER TABLE dbo.ExcelReconciliationRows
DROP CONSTRAINT CK_ExcelReconciliationRows_MappedValues;

ALTER TABLE dbo.ExcelReconciliationRows
ADD CONSTRAINT CK_ExcelReconciliationRows_MappedValues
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
    );

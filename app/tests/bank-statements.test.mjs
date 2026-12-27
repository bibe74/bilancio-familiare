import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseBankStatementRows,
  UnsupportedBankStatementError
} from '../shared/bank-statements.mjs';

const item = (str, x) => ({ str, x });
const row = (y, ...items) => ({ y, items });

test('ING rows parse debit, credit, and wrapped descriptions', () => {
  const movements = parseBankStatementRows('ING', [
    row(500, item('DATA', 55), item('USCITE', 192), item('ENTRATE', 258)),
    row(470, item('01/02/2026', 62), item('12,34', 220), item('Pagamento', 321)),
    row(460, item('dettaglio aggiuntivo', 321)),
    row(445, item('02/02/2026', 62), item('15,00', 271), item('Bonifico', 321))
  ], 3);

  assert.deepEqual(movements, [
    {
      transactionDate: '2026-02-01',
      direction: 'Expense',
      amount: '12.34',
      description: 'Pagamento dettaglio aggiuntivo',
      sourceDate: '01/02/2026',
      sourceAmount: '12,34',
      sourceDescription: 'Pagamento dettaglio aggiuntivo',
      pageNumber: 3
    },
    {
      transactionDate: '2026-02-02',
      direction: 'Income',
      amount: '15.00',
      description: 'Bonifico',
      sourceDate: '02/02/2026',
      sourceAmount: '15,00',
      sourceDescription: 'Bonifico',
      pageNumber: 3
    }
  ]);
});

test('Fineco rows require both date columns and use the matching amount column', () => {
  const movements = parseBankStatementRows('Fineco', [
    row(614, item('31/03/2026', 31)),
    row(227, item('DATA', 31), item('VALUTA', 79), item('USCITE', 140), item('ENTRATE', 200)),
    row(198, item('02/03/2026', 39), item('03/03/2026', 82), item('1.234,56', 162), item('Addebito', 246)),
    row(186, item('04/03/2026', 39), item('05/03/2026', 82), item('20,00', 211), item('Accredito', 246))
  ]);

  assert.deepEqual(
    movements.map(({ transactionDate, direction, amount, description }) => ({
      transactionDate,
      direction,
      amount,
      description
    })),
    [
      {
        transactionDate: '2026-03-02',
        direction: 'Expense',
        amount: '1234.56',
        description: 'Addebito'
      },
      {
        transactionDate: '2026-03-04',
        direction: 'Income',
        amount: '20.00',
        description: 'Accredito'
      }
    ]
  );
});

test('unsupported transaction rows fail instead of being silently omitted', () => {
  assert.throws(
    () => parseBankStatementRows('ING', [
      row(470, item('01/02/2026', 62), item('non leggibile', 220), item('Pagamento', 321))
    ]),
    UnsupportedBankStatementError
  );
});

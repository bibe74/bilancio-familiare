const parseCents = (value) => {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) {
    throw new TypeError('Amounts must be decimal strings with at most two places.');
  }

  const [whole, fractional = ''] = value.split('.');
  if (whole.length > 17) {
    throw new RangeError('Amounts must fit SQL decimal(19, 2).');
  }

  return BigInt(whole) * 100n + BigInt(fractional.padEnd(2, '0'));
};

const formatCents = (cents) => {
  const sign = cents < 0n ? '-' : '';
  const absolute = cents < 0n ? -cents : cents;
  return `${sign}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
};

export const evaluateAllocations = (movementAmount, allocations) => {
  const amountCents = parseCents(movementAmount);
  if (amountCents <= 0n) {
    throw new RangeError('Movement amounts must be greater than zero.');
  }
  if (!Array.isArray(allocations)) {
    throw new TypeError('Allocations must be an array of decimal strings.');
  }

  const allocatedCents = allocations.reduce((total, allocation) => {
    const cents = parseCents(allocation);
    if (cents <= 0n) {
      throw new RangeError('Allocation amounts must be greater than zero.');
    }

    return total + cents;
  }, 0n);
  const remainingCents = amountCents - allocatedCents;

  return {
    allocatedAmount: formatCents(allocatedCents),
    remainingAmount: formatCents(remainingCents),
    isFullyAllocated: remainingCents === 0n
  };
};

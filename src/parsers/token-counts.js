'use strict';

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function addTokens(totals, bucket, value) {
  // A malformed counter must not cancel good usage or invalidate the report.
  if (!validCount(value)) return;
  const sum = totals[bucket] + value;
  if (Number.isSafeInteger(sum)) totals[bucket] = sum;
}

module.exports = { validCount, addTokens };

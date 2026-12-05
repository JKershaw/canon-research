const { cents } = require('./money.cjs');
function subtotal(items) {
  return items.reduce((sum, item) => cents(sum + cents(item.price) * cents(item.quantity)), 0);
}
function total(items, discount = 0) {
  return Math.max(0, subtotal(items) - cents(discount));
}
function receipt(items, discount = 0) {
  return { subtotal: subtotal(items), discount: cents(discount), total: total(items, discount) };
}
module.exports = { subtotal, total, receipt };

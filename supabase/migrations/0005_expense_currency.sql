-- 記帳支援日圓與台幣：金額欄位改名為 amount（原幣別金額），新增 currency 欄位
alter table expenses rename column amount_jpy to amount;
alter table expenses add column currency text not null default 'JPY' check (currency in ('JPY', 'TWD'));
alter table expense_shares rename column amount_jpy to amount;

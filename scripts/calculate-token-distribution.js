// 计算等差数列代币分发总量

function calculateDistribution(firstTerm, commonDiff, count = 10000, referralRate = 0.3) {
  // 计算末项
  const lastTerm = firstTerm - (count - 1) * commonDiff;

  // 等差数列求和：S_n = n * (a1 + a_n) / 2
  const sumWithoutReferral = count * (firstTerm + lastTerm) / 2;

  // 加上推荐奖励
  const totalWithReferral = sumWithoutReferral * (1 + referralRate);

  return {
    firstTerm,
    lastTerm,
    commonDiff,
    count,
    sumWithoutReferral,
    totalWithReferral,
    referralRate: referralRate * 100 + '%'
  };
}

// 总代币供应量
const TOTAL_SUPPLY = 10_240_000;
const PRESALE_ALLOCATION = TOTAL_SUPPLY * 0.8; // 80% = 8,192,000

console.log('=== 代币分发计算 ===\n');
console.log(`总供应量: ${TOTAL_SUPPLY.toLocaleString()}`);
console.log(`预售分配 (80%): ${PRESALE_ALLOCATION.toLocaleString()}\n`);

// 当前参数
console.log('【当前参数】');
const current = calculateDistribution(1238.593, 0.1217);
console.log(`首项: ${current.firstTerm}`);
console.log(`末项: ${current.lastTerm.toFixed(4)}`);
console.log(`公差: ${current.commonDiff}`);
console.log(`不含推荐奖励总计: ${current.sumWithoutReferral.toLocaleString()}`);
console.log(`含推荐奖励总计: ${current.totalWithReferral.toLocaleString()}`);
console.log(`与预算差异: ${(current.totalWithReferral - PRESALE_ALLOCATION).toFixed(2)}\n`);

// 修改后参数
console.log('【修改为 1238.68】');
const modified = calculateDistribution(1238.68, 0.1217);
console.log(`首项: ${modified.firstTerm}`);
console.log(`末项: ${modified.lastTerm.toFixed(4)}`);
console.log(`公差: ${modified.commonDiff}`);
console.log(`不含推荐奖励总计: ${modified.sumWithoutReferral.toLocaleString()}`);
console.log(`含推荐奖励总计: ${modified.totalWithReferral.toLocaleString()}`);
console.log(`与预算差异: ${(modified.totalWithReferral - PRESALE_ALLOCATION).toFixed(2)}\n`);

// 对比
console.log('【差异分析】');
console.log(`首项增加: ${(modified.firstTerm - current.firstTerm).toFixed(3)}`);
console.log(`总量增加: ${(modified.totalWithReferral - current.totalWithReferral).toFixed(2)}`);
console.log(`超出预算: ${(modified.totalWithReferral - PRESALE_ALLOCATION).toFixed(2)}`);
console.log(`超出比例: ${((modified.totalWithReferral - PRESALE_ALLOCATION) / PRESALE_ALLOCATION * 100).toFixed(4)}%`);

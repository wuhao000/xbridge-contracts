const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("ABI Check - getSubscriptionStatus", function () {
  it("应该返回 12 个字段包括 nftId", async function () {
    const [owner, treasury, incentivePool, subscribePool, fundPool, tokenAdmin, burner, user] = await ethers.getSigners();

    // 部署 MockPriceFeed
    const MockPriceFeed = await ethers.getContractFactory("MockPriceFeed");
    const priceFeed = await MockPriceFeed.deploy(3000_00000000n, 8);

    // 部署 Subscribe（会自动部署 XToken 和 MXNFT）
    const Subscribe = await ethers.getContractFactory("Subscribe");
    const subscribe = await Subscribe.deploy(
      await priceFeed.getAddress(),
      treasury.address,
      incentivePool.address,
      subscribePool.address,
      fundPool.address,
      tokenAdmin.address,
      burner.address,
      1000_00000000n,  // targetUSD
      72 * 3600  // lockPeriod
    );

    // 获取自动部署的 XToken 和 MXNFT
    const xTokenAddress = await subscribe.xToken();
    const mxNFTAddress = await subscribe.mxNFT();
    const xToken = await ethers.getContractAt("XToken", xTokenAddress);
    const mxNFT = await ethers.getContractAt("MXNFT", mxNFTAddress);

    // 认购
    const requiredETH = await subscribe.getRequiredETH();
    await subscribe.connect(user).subscribe(treasury.address, { value: requiredETH });

    // 快进 72 小时
    await ethers.provider.send("evm_increaseTime", [72 * 3600 + 1]);
    await ethers.provider.send("evm_mine");

    // 领取
    await subscribe.connect(user).claim();

    // 查询状态
    const status = await subscribe.getSubscriptionStatus(user.address);

    console.log("\n=== getSubscriptionStatus 返回值 ===");
    console.log("subscriptionId:", status.subscriptionId.toString());
    console.log("amount:", ethers.formatEther(status.amount));
    console.log("tokenAmount:", ethers.formatEther(status.tokenAmount));
    console.log("timestamp:", status.timestamp.toString());
    console.log("unlockTime:", status.unlockTime.toString());
    console.log("canWithdraw:", status.canWithdraw);
    console.log("canClaim:", status.canClaim);
    console.log("executed:", status.executed);
    console.log("withdrawn:", status.withdrawn);
    console.log("referrer:", status.referrer);
    console.log("pendingBefore:", status.pendingBefore.toString());
    console.log("nftId:", status.nftId.toString());
    console.log("===================================\n");

    // 验证
    expect(status.subscriptionId).to.equal(1);
    expect(status.executed).to.equal(true);
    expect(status.nftId).to.equal(1);  // 关键：验证 nftId 存在且正确
  });
});

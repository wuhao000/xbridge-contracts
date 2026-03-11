const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("Subscribe Contract", function () {
    const ETH_PRICE = 2500 * 10 ** 8;
    const FIXED_FEE = ethers.parseEther("0.02");
    const LOCK_PERIOD = 72 * 60 * 60;
    const TARGET_USD = 1000 * 10 ** 8;
    const REFERRAL_RATE = 30;
    const NORMAL_SUBSCRIPTIONS = 10000;

    async function deployFixture() {
        const [owner, treasury, incentivePool, subscribePool, fundPool, tokenAdmin, burner, user1, user2, user3, user4] = await ethers.getSigners();

        const MockPriceFeed = await ethers.getContractFactory("MockPriceFeed");
        const priceFeed = await MockPriceFeed.deploy(ETH_PRICE, 8);

        const Subscribe = await ethers.getContractFactory("Subscribe");
        const subscribe = await Subscribe.deploy(
            await priceFeed.getAddress(),
            treasury.address,
            incentivePool.address,
            subscribePool.address,
            fundPool.address,
            tokenAdmin.address,
            burner.address,
            TARGET_USD,
            LOCK_PERIOD
        );

        const xTokenAddress = await subscribe.xToken();
        const mxNFTAddress = await subscribe.mxNFT();
        const xToken = await ethers.getContractAt("XToken", xTokenAddress);
        const mxNFT = await ethers.getContractAt("MXNFT", mxNFTAddress);

        return { subscribe, xToken, mxNFT, priceFeed, owner, treasury, incentivePool, subscribePool, fundPool, tokenAdmin, burner, user1, user2, user3, user4 };
    }

    describe("部署", function () {
        it("应该正确部署", async function () {
            const { subscribe, xToken, mxNFT, treasury, incentivePool, subscribePool, fundPool } = await loadFixture(deployFixture);

            expect(await subscribe.treasury()).to.equal(treasury.address);
            expect(await subscribe.incentivePool()).to.equal(incentivePool.address);
            expect(await subscribe.subscribePool()).to.equal(subscribePool.address);
            expect(await subscribe.fundPool()).to.equal(fundPool.address);
            expect(await subscribe.nextExecuteId()).to.equal(1);
            expect(await xToken.totalSupply()).to.equal(ethers.parseEther("10240000"));
        });

        it("代币应正确分配到国库池和激励池", async function () {
            const { xToken, subscribe, treasury, incentivePool } = await loadFixture(deployFixture);

            const totalSupply = ethers.parseEther("10240000");
            expect(await xToken.balanceOf(treasury.address)).to.equal(totalSupply * 10n / 100n);
            expect(await xToken.balanceOf(incentivePool.address)).to.equal(totalSupply * 10n / 100n);
            expect(await xToken.balanceOf(await subscribe.getAddress())).to.equal(totalSupply * 80n / 100n);
        });

        it("不应该用零地址部署", async function () {
            const MockPriceFeed = await ethers.getContractFactory("MockPriceFeed");
            const priceFeed = await MockPriceFeed.deploy(ETH_PRICE, 8);
            const Subscribe = await ethers.getContractFactory("Subscribe");

            await expect(Subscribe.deploy(
                ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress, 0, 0
            )).to.be.revertedWithCustomError(Subscribe, "ZeroAddress");
        });
    });

    describe("邀请码验证", function () {
        it("邀请码为空地址时应 revert", async function () {
            const { subscribe, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await expect(subscribe.connect(user1).subscribe(ethers.ZeroAddress, { value: requiredETH }))
                .to.be.revertedWithCustomError(subscribe, "InvalidReferrer");
        });

        it("邀请码为未认购地址时应 revert", async function () {
            const { subscribe, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await expect(subscribe.connect(user1).subscribe(user2.address, { value: requiredETH }))
                .to.be.revertedWithCustomError(subscribe, "InvalidReferrer");
        });

        it("邀请码为国库池地址时应通过", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await expect(subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH }))
                .to.emit(subscribe, "Subscribed");

            expect(await subscribe.totalSubscriptions()).to.equal(1);
            expect(await subscribe.hasSubscribed(user1.address)).to.be.true;
        });

        it("邀请码为已认购地址时应通过", async function () {
            const { subscribe, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            // user1 先认购（使用国库池地址作为邀请码）
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            // user2 使用 user1 作为邀请码
            await expect(subscribe.connect(user2).subscribe(user1.address, { value: requiredETH }))
                .to.emit(subscribe, "Subscribed");

            const sub = await subscribe.subscriptions(2);
            expect(sub.referrer).to.equal(user1.address);
        });
    });

    describe("认购", function () {
        it("应该成功认购", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await expect(subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH }))
                .to.emit(subscribe, "Subscribed");

            expect(await subscribe.totalSubscriptions()).to.equal(1);
            expect(await subscribe.hasSubscribed(user1.address)).to.be.true;
        });

        it("不能重复认购", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await expect(subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH }))
                .to.be.revertedWithCustomError(subscribe, "AlreadySubscribed");
        });

        it("ETH不足应失败", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            await expect(subscribe.connect(user1).subscribe(treasury.address, { value: ethers.parseEther("0.1") }))
                .to.be.revertedWithCustomError(subscribe, "InsufficientETH");
        });
    });

    describe("撤销", function () {
        it("72小时内可撤销", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await expect(subscribe.connect(user1).withdraw())
                .to.emit(subscribe, "Withdrawn");

            const sub = await subscribe.subscriptions(1);
            expect(sub.withdrawn).to.be.true;
        });

        it("72小时后不能撤销", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);

            await expect(subscribe.connect(user1).withdraw())
                .to.be.revertedWithCustomError(subscribe, "LockPeriodEnded");
        });

        it("撤销后可以重新认购", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            // 第一次认购
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            expect(await subscribe.hasSubscribed(user1.address)).to.be.true;
            const firstSubId = await subscribe.userSubscription(user1.address);
            expect(firstSubId).to.equal(1);

            // 撤销
            await subscribe.connect(user1).withdraw();
            expect(await subscribe.hasSubscribed(user1.address)).to.be.false;
            expect(await subscribe.userSubscription(user1.address)).to.equal(0);

            // 重新认购
            await expect(subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH }))
                .to.emit(subscribe, "Subscribed");

            // 新的认购 ID 应该是 2
            const newSubId = await subscribe.userSubscription(user1.address);
            expect(newSubId).to.equal(2);
            expect(await subscribe.hasSubscribed(user1.address)).to.be.true;

            // 旧记录仍标记为 withdrawn
            const oldSub = await subscribe.subscriptions(1);
            expect(oldSub.withdrawn).to.be.true;
        });

        it("撤销后重新认购再提取应正常工作", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            // 认购 → 撤销 → 重新认购
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user1).withdraw();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);

            // 提取应成功
            await expect(subscribe.connect(user1).claim())
                .to.emit(subscribe, "Executed");

            // 应收到第 1 个执行位置的代币（撤销释放了名额）
            const tokenAmount = await subscribe.calculateTokenAmount(1);
            expect(await xToken.balanceOf(user1.address)).to.equal(tokenAmount);
            expect(await mxNFT.ownerOf(1)).to.equal(user1.address);
        });

        it("撤销后认购进度应减少", async function () {
            const { subscribe, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user2).subscribe(treasury.address, { value: requiredETH });
            expect(await subscribe.totalSubscriptions()).to.equal(2);

            const statsBefore = await subscribe.getPresaleStats();
            expect(statsBefore.subscribed).to.equal(2);

            await subscribe.connect(user1).withdraw();
            expect(await subscribe.totalSubscriptions()).to.equal(1);

            const statsAfter = await subscribe.getPresaleStats();
            expect(statsAfter.subscribed).to.equal(1);
            expect(statsAfter.remaining).to.equal(statsBefore.remaining + 1n);
        });

        it("撤销后不能作为推荐人", async function () {
            const { subscribe, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user1).withdraw();

            expect(await subscribe.hasSubscribed(user1.address)).to.be.false;

            await expect(subscribe.connect(user2).subscribe(user1.address, { value: requiredETH }))
                .to.be.revertedWithCustomError(subscribe, "InvalidReferrer");
        });

        it("推荐人撤销后，被推荐人领取时奖励应转入国库", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            // A 认购，B 用 A 做推荐人
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user2).subscribe(user1.address, { value: requiredETH });

            // A 撤销
            await subscribe.connect(user1).withdraw();

            // 等待锁定期结束
            await time.increase(73 * 60 * 60);

            const treasuryBalanceBefore = await xToken.balanceOf(treasury.address);
            const user1BalanceBefore = await xToken.balanceOf(user1.address);

            // B 领取
            await subscribe.connect(user2).claim();

            // A 不应该收到推荐奖励
            expect(await xToken.balanceOf(user1.address)).to.equal(user1BalanceBefore);

            // 推荐奖励应转入国库（B 是第 1 个执行的，代币按位置 1 算）
            const tokenAmount = await subscribe.calculateTokenAmount(1);
            const referralReward = tokenAmount * 30n / 100n;
            expect(await xToken.balanceOf(treasury.address)).to.equal(treasuryBalanceBefore + referralReward);

            // B 应收到自己的代币
            expect(await xToken.balanceOf(user2.address)).to.equal(tokenAmount);

            // B 的 NFT 编号应为 1（A 撤销没铸造过）
            const sub = await subscribe.subscriptions(2);
            expect(sub.nftId).to.equal(1);
            expect(await mxNFT.ownerOf(1)).to.equal(user2.address);
        });
    });

    describe("提取 (claim)", function () {
        it("72小时后可以提取", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);

            await expect(subscribe.connect(user1).claim())
                .to.emit(subscribe, "Executed");

            const tokenAmount = await subscribe.calculateTokenAmount(1);
            expect(await xToken.balanceOf(user1.address)).to.equal(tokenAmount);
            expect(await mxNFT.ownerOf(1)).to.equal(user1.address);
        });

        it("72小时内不能提取", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await expect(subscribe.connect(user1).claim())
                .to.be.revertedWithCustomError(subscribe, "StillLocked");
        });

        it("应该自动按顺序执行前面的订单", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1, user2, user3 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            
            // 三个用户依次认购（都使用国库池地址作为邀请码）
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user2).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user3).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);

            // user3 先提取，应该自动执行 user1 和 user2 的订单
            await subscribe.connect(user3).claim();

            // 验证所有人都收到了代币和 NFT
            expect(await xToken.balanceOf(user1.address)).to.be.gt(0);
            expect(await xToken.balanceOf(user2.address)).to.be.gt(0);
            expect(await xToken.balanceOf(user3.address)).to.be.gt(0);

            // NFT 按顺序分配
            expect(await mxNFT.ownerOf(1)).to.equal(user1.address);
            expect(await mxNFT.ownerOf(2)).to.equal(user2.address);
            expect(await mxNFT.ownerOf(3)).to.equal(user3.address);

            // nextExecuteId 应该更新
            expect(await subscribe.nextExecuteId()).to.equal(4);
        });

        it("应该跳过已撤销的订单", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1, user2, user3 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user2).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user3).subscribe(treasury.address, { value: requiredETH });

            // user2 撤销
            await subscribe.connect(user2).withdraw();

            await time.increase(73 * 60 * 60);

            // user3 提取
            await subscribe.connect(user3).claim();

            // user1 和 user3 有代币
            expect(await xToken.balanceOf(user1.address)).to.be.gt(0);
            expect(await xToken.balanceOf(user2.address)).to.equal(0); // 已撤销
            expect(await xToken.balanceOf(user3.address)).to.be.gt(0);

            // NFT 分配给 user1 和 user3
            expect(await mxNFT.ownerOf(1)).to.equal(user1.address);
            expect(await mxNFT.ownerOf(2)).to.equal(user3.address); // user2撤销，user3是第2个NFT
        });

        it("应该跳过仍在锁定期的订单", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            
            // user1 认购
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            
            // 过了72小时
            await time.increase(73 * 60 * 60);
            
            // user2 认购（此时 user1 已解锁，user2 还在锁定期）
            await subscribe.connect(user2).subscribe(treasury.address, { value: requiredETH });

            // user1 提取，只执行自己的
            await subscribe.connect(user1).claim();
            
            expect(await xToken.balanceOf(user1.address)).to.be.gt(0);
            expect(await xToken.balanceOf(user2.address)).to.equal(0);
            expect(await mxNFT.ownerOf(1)).to.equal(user1.address);
        });

        it("应该正确处理推荐奖励", async function () {
            const { subscribe, xToken, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            
            // user1 使用国库池地址认购
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            // user2 使用 user1 作为推荐人
            await subscribe.connect(user2).subscribe(user1.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);

            // user2 提取，会同时执行 user1
            await subscribe.connect(user2).claim();

            // user1 收到自己的代币 + user2 的推荐奖励
            const token1 = await subscribe.calculateTokenAmount(1);
            const token2 = await subscribe.calculateTokenAmount(2);
            const referralReward = token2 * BigInt(REFERRAL_RATE) / 100n;
            
            expect(await xToken.balanceOf(user1.address)).to.equal(token1 + referralReward);
        });

        it("推荐人为国库池时奖励转国库", async function () {
            const { subscribe, xToken, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            // 使用国库池地址作为推荐人
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            const treasuryBefore = await xToken.balanceOf(treasury.address);

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user1).claim();

            const token1 = await subscribe.calculateTokenAmount(1);
            const referralReward = token1 * BigInt(REFERRAL_RATE) / 100n;
            
            // 推荐人是国库池，奖励转入国库
            expect(await xToken.balanceOf(treasury.address)).to.equal(treasuryBefore + referralReward);
        });

        it("不能重复提取", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user1).claim();

            await expect(subscribe.connect(user1).claim())
                .to.be.revertedWithCustomError(subscribe, "AlreadyExecuted");
        });

        it("B领取时应自动执行A的订单，代币按执行顺序分配", async function () {
            const { subscribe, xToken, mxNFT, treasury, user1, user2 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            // A 认购（id=1），B 用 A 做推荐人认购（id=2）
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user2).subscribe(user1.address, { value: requiredETH });

            // 都过了冷静期
            await time.increase(73 * 60 * 60);

            // A 没领，B 去领 → A 被自动执行
            await subscribe.connect(user2).claim();

            const tokenAmount1 = await subscribe.calculateTokenAmount(1);
            const tokenAmount2 = await subscribe.calculateTokenAmount(2);
            const referralReward = tokenAmount2 * 30n / 100n;

            // A 总余额 = 自己的代币（第1位）+ B 的推荐奖励
            expect(await xToken.balanceOf(user1.address)).to.equal(tokenAmount1 + referralReward);

            // B 拿到第 2 位的代币
            expect(await xToken.balanceOf(user2.address)).to.equal(tokenAmount2);

            // NFT: A=#1, B=#2
            expect(await mxNFT.ownerOf(1)).to.equal(user1.address);
            expect(await mxNFT.ownerOf(2)).to.equal(user2.address);
        });
    });

    describe("ETH 流向", function () {
        it("1000 USD ETH 应转入认购池", async function () {
            const { subscribe, treasury, subscribePool, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            const poolBefore = await ethers.provider.getBalance(subscribePool.address);

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user1).claim();

            const baseETH = await subscribe.getBaseETH();
            const poolAfter = await ethers.provider.getBalance(subscribePool.address);
            expect(poolAfter - poolBefore).to.equal(baseETH);
        });

        it("0.02 ETH 应在认购时转入基金池", async function () {
            const { subscribe, treasury, fundPool, user1 } = await loadFixture(deployFixture);

            const poolBefore = await ethers.provider.getBalance(fundPool.address);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            const poolAfter = await ethers.provider.getBalance(fundPool.address);
            expect(poolAfter - poolBefore).to.equal(FIXED_FEE);
        });
    });

    describe("超募", function () {
        // 辅助函数：通过直接修改存储跳到接近 10000 的认购数
        async function fastForwardSubscriptions(subscribe, treasury, count) {
            // 使用 hardhat_setStorageAt 直接修改 totalSubscriptions
            // totalSubscriptions 是 slot 索引需要根据合约布局计算
            // 但为了简单起见，我们使用一个循环来模拟少量认购
            // 这里我们先手动认购几个，然后用 setStorageAt 跳到 9999
            const signers = await ethers.getSigners();
            const subscribeAddr = await subscribe.getAddress();
            
            // 直接设置 totalSubscriptions = count
            // Subscribe 合约中 totalSubscriptions 在 immutable 变量之后
            // 需要找到正确的 storage slot
            // totalSubscriptions (uint32) 和 nextExecuteId (uint32) 打包在同一个 slot
            // 在 Ownable (slot 0) + ReentrancyGuard (slot 1) 之后
            // immutable 变量不占 storage slot
            // 所以 totalSubscriptions (uint32) + nextExecuteId (uint32) 在 slot 2
            // paused (bool) + ended (bool) 可能也在 slot 2 中

            // 为了安全起见，先获取当前值来验证 slot
            const slot2 = await ethers.provider.getStorage(subscribeAddr, 2);

            // slot 2 布局 (从低位到高位):
            // totalSubscriptions: uint32 (4 bytes) - bits 0-31
            // nextSubscriptionId: uint32 (4 bytes) - bits 32-63
            // nextExecuteId: uint32 (4 bytes) - bits 64-95
            // executedCount: uint32 (4 bytes) - bits 96-127
            // paused: bool (1 byte) - bit 128
            // ended: bool (1 byte) - bit 136

            // 设置 totalSubscriptions = count, nextSubscriptionId = count, nextExecuteId = count + 1, executedCount = count
            const newValue = ethers.toBeHex(
                BigInt(count) | (BigInt(count) << 32n) | (BigInt(count + 1) << 64n) | (BigInt(count) << 96n),
                32
            );
            await ethers.provider.send("hardhat_setStorageAt", [
                subscribeAddr,
                ethers.toBeHex(2, 32),
                newValue
            ]);
        }

        it("第 10001 个认购不赠送代币", async function () {
            const { subscribe, xToken, treasury, user1 } = await loadFixture(deployFixture);

            // 跳到 totalSubscriptions = 10000
            await fastForwardSubscriptions(subscribe, treasury, NORMAL_SUBSCRIPTIONS);
            expect(await subscribe.totalSubscriptions()).to.equal(NORMAL_SUBSCRIPTIONS);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            // 应该是第 10001 个
            expect(await subscribe.totalSubscriptions()).to.equal(NORMAL_SUBSCRIPTIONS + 1);

            // tokenAmount 应该为 0
            const sub = await subscribe.subscriptions(NORMAL_SUBSCRIPTIONS + 1);
            expect(sub.tokenAmount).to.equal(0);
        });

        it("超募仍收取 ETH", async function () {
            const { subscribe, treasury, subscribePool, fundPool, user1 } = await loadFixture(deployFixture);

            await fastForwardSubscriptions(subscribe, treasury, NORMAL_SUBSCRIPTIONS);

            const requiredETH = await subscribe.getRequiredETH();
            const subscribePoolBefore = await ethers.provider.getBalance(subscribePool.address);
            const fundPoolBefore = await ethers.provider.getBalance(fundPool.address);

            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user1).claim();

            const baseETH = await subscribe.getBaseETH();
            expect(await ethers.provider.getBalance(subscribePool.address) - subscribePoolBefore).to.equal(baseETH);
            expect(await ethers.provider.getBalance(fundPool.address) - fundPoolBefore).to.equal(FIXED_FEE);
        });

        it("超募仍铸造 NFT", async function () {
            const { subscribe, mxNFT, treasury, user1 } = await loadFixture(deployFixture);

            await fastForwardSubscriptions(subscribe, treasury, NORMAL_SUBSCRIPTIONS);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user1).claim();

            // 应该铸造了 NFT
            const sub = await subscribe.subscriptions(NORMAL_SUBSCRIPTIONS + 1);
            expect(sub.nftId).to.be.gt(0);
            expect(await mxNFT.ownerOf(sub.nftId)).to.equal(user1.address);
        });

        it("超募无推荐奖励", async function () {
            const { subscribe, xToken, treasury, user1, user2 } = await loadFixture(deployFixture);

            // user1 先认购（在正常范围内）
            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            // 跳到 10000
            await fastForwardSubscriptions(subscribe, treasury, NORMAL_SUBSCRIPTIONS);

            // user2 超募，使用 user1 作为推荐人
            await subscribe.connect(user2).subscribe(user1.address, { value: requiredETH });

            const user1BalanceBefore = await xToken.balanceOf(user1.address);

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user2).claim();

            // user1 不应该收到推荐奖励（因为 user2 是超募，tokenAmount=0）
            expect(await xToken.balanceOf(user1.address)).to.equal(user1BalanceBefore);
            // user2 不应该收到代币
            expect(await xToken.balanceOf(user2.address)).to.equal(0);
        });
    });

    describe("金额计算", function () {
        it("getBaseETH 应等于 targetUSD / ethPrice（精度对齐）", async function () {
            const { subscribe } = await loadFixture(deployFixture);

            const baseETH = await subscribe.getBaseETH();
            // TARGET_USD = 1000 * 10^8, ETH_PRICE = 2500 * 10^8
            // baseETH = (1000 * 10^8 * 10^18) / (2500 * 10^8) = 1000/2500 * 10^18 = 0.4 ETH
            expect(baseETH).to.equal(ethers.parseEther("0.4"));
        });

        it("getRequiredETH 应等于 baseETH + FIXED_FEE", async function () {
            const { subscribe } = await loadFixture(deployFixture);

            const baseETH = await subscribe.getBaseETH();
            const requiredETH = await subscribe.getRequiredETH();
            expect(requiredETH).to.equal(baseETH + FIXED_FEE);
        });

        it("targetUSD 未乘 10^8 时 baseETH 接近 0（防止部署参数错误）", async function () {
            const [owner, treasury, incentivePool, subscribePool, fundPool, tokenAdmin, burner] = await ethers.getSigners();
            const MockPriceFeed = await ethers.getContractFactory("MockPriceFeed");
            const priceFeed = await MockPriceFeed.deploy(ETH_PRICE, 8);
            const Subscribe = await ethers.getContractFactory("Subscribe");

            // 错误：传入 1000 而不是 1000 * 10^8
            const badSubscribe = await Subscribe.deploy(
                await priceFeed.getAddress(),
                treasury.address, incentivePool.address, subscribePool.address,
                fundPool.address, tokenAdmin.address, burner.address,
                1000, LOCK_PERIOD
            );

            const baseETH = await badSubscribe.getBaseETH();
            // 1000 * 10^18 / (2500 * 10^8) = 4000000000 wei ≈ 0.000000004 ETH
            // 这个值远小于合理范围，说明参数传错了
            expect(baseETH).to.be.lt(ethers.parseEther("0.00001"));
        });
    });

    describe("查询函数", function () {
        it("应该正确估算待处理数量", async function () {
            const { subscribe, treasury, user1, user2, user3 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user2).subscribe(treasury.address, { value: requiredETH });
            await subscribe.connect(user3).subscribe(treasury.address, { value: requiredETH });

            await time.increase(73 * 60 * 60);

            // user3 前面有 2 个待处理
            expect(await subscribe.estimatePendingBefore(user3.address)).to.equal(2);
            expect(await subscribe.estimatePendingBefore(user1.address)).to.equal(0);
        });

        it("应该返回正确的认购状态", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            const status = await subscribe.getSubscriptionStatus(user1.address);
            expect(status.subscriptionId).to.equal(1);
            expect(status.canWithdraw).to.be.true;
            expect(status.canClaim).to.be.false;

            await time.increase(73 * 60 * 60);

            const status2 = await subscribe.getSubscriptionStatus(user1.address);
            expect(status2.canWithdraw).to.be.false;
            expect(status2.canClaim).to.be.true;
        });

        it("应该返回正确的预售统计", async function () {
            const { subscribe, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            const stats = await subscribe.getPresaleStats();
            expect(stats.total).to.equal(NORMAL_SUBSCRIPTIONS);
            expect(stats.subscribed).to.equal(1);
            expect(stats.remaining).to.equal(NORMAL_SUBSCRIPTIONS - 1);
            expect(stats.executed).to.equal(0);

            await time.increase(73 * 60 * 60);
            await subscribe.connect(user1).claim();

            const stats2 = await subscribe.getPresaleStats();
            expect(stats2.executed).to.equal(1);
        });
    });

    describe("管理函数", function () {
        it("owner 可以暂停", async function () {
            const { subscribe, owner, treasury, user1 } = await loadFixture(deployFixture);

            await subscribe.connect(owner).setPaused(true);
            
            const requiredETH = await subscribe.getRequiredETH();
            await expect(subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH }))
                .to.be.revertedWithCustomError(subscribe, "ContractPaused");
        });

        it("tokenAdmin 可以结束预售，剩余代币转入激励池", async function () {
            const { subscribe, xToken, tokenAdmin, incentivePool } = await loadFixture(deployFixture);

            const contractBalance = await xToken.balanceOf(await subscribe.getAddress());
            const incentiveBefore = await xToken.balanceOf(incentivePool.address);

            await subscribe.connect(tokenAdmin).endPresale();

            // 剩余代币应转入激励池
            expect(await xToken.balanceOf(incentivePool.address)).to.equal(incentiveBefore + contractBalance);
            // 合约余额应为 0
            expect(await xToken.balanceOf(await subscribe.getAddress())).to.equal(0);
        });

        it("owner 可以紧急提取", async function () {
            const { subscribe, owner, treasury, user1 } = await loadFixture(deployFixture);

            const requiredETH = await subscribe.getRequiredETH();
            await subscribe.connect(user1).subscribe(treasury.address, { value: requiredETH });

            const ownerBefore = await ethers.provider.getBalance(owner.address);
            const contractBalance = await ethers.provider.getBalance(await subscribe.getAddress());

            const tx = await subscribe.connect(owner).emergencyWithdraw();
            const receipt = await tx.wait();
            const gasUsed = receipt.gasUsed * receipt.gasPrice;

            const ownerAfter = await ethers.provider.getBalance(owner.address);
            expect(ownerAfter - ownerBefore + gasUsed).to.equal(contractBalance);
        });
    });
});

describe("MXNFT Contract", function () {
    async function deployNFTFixture() {
        const [owner, subscribeContract, burner, user1, tokenAdmin] = await ethers.getSigners();
        const MXNFT = await ethers.getContractFactory("MXNFT");
        const mxNFT = await MXNFT.deploy(subscribeContract.address, burner.address, tokenAdmin.address);
        return { mxNFT, owner, subscribeContract, burner, user1, tokenAdmin };
    }

    it("只有认购合约能铸造", async function () {
        const { mxNFT, subscribeContract, user1 } = await loadFixture(deployNFTFixture);

        await mxNFT.connect(subscribeContract).mint(user1.address);
        expect(await mxNFT.ownerOf(1)).to.equal(user1.address);

        await expect(mxNFT.connect(user1).mint(user1.address))
            .to.be.revertedWithCustomError(mxNFT, "NFT_OnlySubscribeContract");
    });

    it("没有供应量上限", async function () {
        const { mxNFT, subscribeContract, user1 } = await loadFixture(deployNFTFixture);

        // 铸造多个 NFT 验证没有上限限制
        for (let i = 0; i < 5; i++) {
            await mxNFT.connect(subscribeContract).mint(user1.address);
        }
        expect(await mxNFT.totalSupply()).to.equal(5);
    });

    it("只有 burner 能销毁", async function () {
        const { mxNFT, subscribeContract, burner, user1 } = await loadFixture(deployNFTFixture);

        await mxNFT.connect(subscribeContract).mint(user1.address);
        
        // 非 burner 不能销毁
        await expect(mxNFT.connect(user1).burn(1))
            .to.be.revertedWithCustomError(mxNFT, "NFT_OnlyBurner");
        
        // burner 可以销毁
        await expect(mxNFT.connect(burner).burn(1))
            .to.emit(mxNFT, "NFTBurned");
        
        // 销毁后查询应该失败
        await expect(mxNFT.ownerOf(1)).to.be.reverted;
    });
});

describe("XToken Contract", function () {
    async function deployTokenFixture() {
        const [treasury, incentivePool, subscribeContract, tokenAdmin] = await ethers.getSigners();
        const XToken = await ethers.getContractFactory("XToken");
        const xToken = await XToken.deploy(treasury.address, incentivePool.address, subscribeContract.address, tokenAdmin.address);
        return { xToken, treasury, incentivePool, subscribeContract, tokenAdmin };
    }

    it("应该正确分配代币", async function () {
        const { xToken, treasury, incentivePool, subscribeContract } = await loadFixture(deployTokenFixture);

        const totalSupply = ethers.parseEther("10240000");
        expect(await xToken.balanceOf(treasury.address)).to.equal(totalSupply * 10n / 100n);
        expect(await xToken.balanceOf(incentivePool.address)).to.equal(totalSupply * 10n / 100n);
        expect(await xToken.balanceOf(subscribeContract.address)).to.equal(totalSupply * 80n / 100n);
    });
});

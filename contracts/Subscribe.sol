// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title Subscribe Contract
 * @notice MacroX眼镜预售认购合约（完全去中心化版本）
 * @custom:version 1.0.0
 * @dev 核心功能：
 * 1. 接收ETH认购（targetUSD 等值 ETH + 0.02 ETH 固定费用）
 * 2. 锁定期内可撤销
 * 3. 锁定期后用户自己提取代币和NFT
 * 4. 提取时自动按顺序铸造前面未铸造的订单
 * 5. 推荐奖励30%（邀请人必须是已认购用户或国库池地址）
 * 6. 支持超募：超过10000个认购后继续接受，但不赠送代币和推荐奖励
 *
 * 代币分发公式（等差数列，仅前10000个）：
 * - 首项 a1 ≈ 1238.593
 * - 公差 d = -0.1217
 * - 第n项: a_n = a1 - (n-1) * 0.1217
 * - 末项 a_10000 ≈ 21.71
 * - 10000项总计(含30%推荐) ≈ 8,192,000 (即80%代币全部分完)
 *
 * 多签钱包（5个）：
 * - 国库池 (treasury)：10%代币 + 无推荐人时的推荐奖励
 * - 激励池 (incentivePool)：10%代币
 * - 认购池 (subscribePool)：接收 targetUSD 等值 ETH
 * - 基金池 (fundPool)：接收 0.02 ETH 固定费用
 * - 代币管理 (tokenAdmin)：触发结束预售，剩余代币转入此地址
 */

import "./XToken.sol";
import "./MXNFT.sol";

interface AggregatorV3Interface {
    function latestRoundData() external view returns (
        uint80 roundId,
        int256 answer,
        uint256 startedAt,
        uint256 updatedAt,
        uint80 answeredInRound
    );
}

// ============================================
// Custom Errors
// ============================================
error ZeroAddress();
error ContractPaused();
error PresaleEnded();
error InsufficientETH();
error RefundFailed();
error TransferFailed();
error InvalidPrice();
error StalePrice();
error InvalidSubscriptionNumber();
error AlreadySubscribed();
error NoSubscription();
error AlreadyExecuted();
error AlreadyWithdrawn();
error StillLocked();
error LockPeriodEnded();
error AlreadyEndedError();
error UseSubscribeFunction();
error InvalidReferrer();
error NotTokenAdmin();
error InsufficientGas(uint256 required, uint256 available);

contract Subscribe is Ownable, ReentrancyGuard {
    // ============================================
    // Constants
    // ============================================

    /// @notice 合约版本号
    uint256 public constant VERSION = 1;

    /// @notice 固定费用：0.02 ETH
    uint256 public constant FIXED_FEE = 0.02 ether;

    /// @notice 正常认购数量（前10000个有代币赠送）
    uint32 public constant NORMAL_SUBSCRIPTIONS = 10000;

    /// @notice 推荐奖励比例（30%）
    uint8 public constant REFERRAL_RATE = 30;
    
    /// @notice 等差数列首项（18位精度）：≈1238.593 * 10^18
    /// @dev 等差数列求和公式：S = n * (a1 + an) / 2，其中 S = 8192000 / 1.3（含30%推荐奖励），n = 10000，an = a1 - 9999 * d
    /// @dev 反推首项：a1 = (2 * S / n + 9999 * d) / 2 = (2 * 6301538.46 / 10000 + 9999 * 0.1217) / 2 ≈ 1238.593
    uint256 public constant FIRST_TERM = 1238_592996153846153846;

    /// @notice 等差数列公差（18位精度）：0.1217 * 10^18
    uint256 public constant COMMON_DIFF = 121700000000000000;
    
    /// @notice 价格数据最大有效期（1小时）
    uint256 public constant PRICE_STALENESS_THRESHOLD = 1 hours;
    
    /// @notice 执行单个订单预估 Gas 消耗（用于动态 Gas 保护）
    uint256 public constant GAS_PER_EXECUTE = 300000;

    // ============================================
    // State Variables
    // ============================================

    /// @notice 目标USD金额（8位小数，Chainlink精度）
    uint256 public immutable targetUSD;

    /// @notice 锁定期（秒）
    uint32 public immutable lockPeriod;

    /// @notice X代币合约
    XToken public immutable xToken;
    
    /// @notice MX NFT合约
    MXNFT public immutable mxNFT;
    
    /// @notice Chainlink价格预言机
    AggregatorV3Interface public immutable priceFeed;
    
    /// @notice 国库池地址（接收 10% 代币 + 无推荐人时的推荐奖励）
    address public immutable treasury;
    
    /// @notice 激励池地址（接收 10% 代币）
    address public immutable incentivePool;
    
    /// @notice 认购池地址（接收 targetUSD 等值 ETH）
    address public immutable subscribePool;
    
    /// @notice 基金池地址（接收 0.02 ETH 固定费用）
    address public immutable fundPool;

    /// @notice 代币管理地址（触发结束预售，接收剩余代币）
    address public immutable tokenAdmin;
    
    /// @notice 已认购数量（有效的，撤销后会减少）
    uint32 public totalSubscriptions;

    /// @notice 下一个认购ID（只增不减，用于分配唯一ID）
    uint32 public nextSubscriptionId;

    /// @notice 下一个待执行的认购ID（用于顺序铸造）
    uint32 public nextExecuteId;

    /// @notice 已执行（claim）的有效认购数量，用于动态计算代币
    uint32 public executedCount;
    
    /// @notice 合约是否暂停
    bool public paused;
    
    /// @notice 预售是否结束
    bool public ended;

    // ============================================
    // Structs
    // ============================================
    
    struct Subscription {
        // slot 1 (28 bytes)
        address subscriber;      // 20 bytes - 认购者地址
        uint48 timestamp;        // 6 bytes  - 认购时间
        bool executed;           // 1 byte   - 是否已执行
        bool withdrawn;          // 1 byte   - 是否已撤销
        // slot 2 (24 bytes)
        address referrer;        // 20 bytes - 推荐人地址
        uint32 nftId;           // 4 bytes  - NFT ID（支持超过10000）
        // slot 3 (32 bytes) - 打包两个金额
        uint128 baseAmount;      // 16 bytes - targetUSD 等值 ETH（最大约 3.4e38 wei）
        uint128 tokenAmount;     // 16 bytes - 应获得的代币数量（超募时为0）
    }

    // ============================================
    // Mappings
    // ============================================
    
    mapping(uint256 => Subscription) public subscriptions;
    mapping(address => uint256) public userSubscription;

    // ============================================
    // Events
    // ============================================
    
    event Subscribed(
        uint256 indexed subscriptionId,
        address indexed subscriber,
        uint256 amount,
        uint256 tokenAmount,
        address referrer
    );
    
    event Withdrawn(
        uint256 indexed subscriptionId,
        address indexed subscriber,
        uint256 amount
    );
    
    event Executed(
        uint256 indexed subscriptionId,
        address indexed subscriber,
        uint256 tokenAmount,
        uint256 nftId
    );
    
    event ReferralReward(
        address indexed referrer,
        address indexed subscriber,
        uint256 amount
    );
    
    event PresaleEndedEvent(uint256 totalSubscriptions, uint256 remainingTokens);

    // ============================================
    // Modifiers
    // ============================================
    
    modifier whenNotPaused() {
        if (paused) revert ContractPaused();
        _;
    }
    
    modifier whenNotEnded() {
        if (ended) revert PresaleEnded();
        _;
    }

    // ============================================
    // Constructor
    // ============================================
    
    /// @param _targetUSD 认购金额（USD），需乘以 10^8 与 Chainlink 精度对齐，如 1000 USD 传 1000_00000000
    /// @param _lockPeriod 锁定期（秒），如 72 小时传 259200，锁定期内可撤销
    constructor(
        address _priceFeed,
        address _treasury,
        address _incentivePool,
        address _subscribePool,
        address _fundPool,
        address _tokenAdmin,
        address _burner,
        uint256 _targetUSD,
        uint32 _lockPeriod
    ) Ownable(msg.sender) {
        if (_priceFeed == address(0)) revert ZeroAddress();
        if (_treasury == address(0)) revert ZeroAddress();
        if (_incentivePool == address(0)) revert ZeroAddress();
        if (_subscribePool == address(0)) revert ZeroAddress();
        if (_fundPool == address(0)) revert ZeroAddress();
        if (_tokenAdmin == address(0)) revert ZeroAddress();
        if (_burner == address(0)) revert ZeroAddress();
        if (_targetUSD == 0) revert ZeroAddress();
        if (_lockPeriod == 0) revert ZeroAddress();

        treasury = _treasury;
        incentivePool = _incentivePool;
        subscribePool = _subscribePool;
        fundPool = _fundPool;
        tokenAdmin = _tokenAdmin;
        targetUSD = _targetUSD;
        lockPeriod = _lockPeriod;
        priceFeed = AggregatorV3Interface(_priceFeed);
        // nextSubscriptionId 从 0 开始（默认值），第一个认购 ID 为 1（先 ++ 再赋值）
        // nextExecuteId 初始化为 1，与第一个认购 ID 对齐
        nextExecuteId = 1;

        mxNFT = new MXNFT(address(this), _burner, _tokenAdmin);
        xToken = new XToken(_treasury, _incentivePool, address(this), _tokenAdmin);
    }

    // ============================================
    // View Functions
    // ============================================
    
    function getETHPrice() public view returns (uint256) {
        (
            uint80 roundId,
            int256 price,
            ,
            uint256 updatedAt,
            uint80 answeredInRound
        ) = priceFeed.latestRoundData();
        
        // 检查价格有效性
        if (price <= 0) revert InvalidPrice();
        
        // 检查数据新鲜度（不超过1小时）
        if (block.timestamp - updatedAt > PRICE_STALENESS_THRESHOLD) revert StalePrice();
        
        // 检查 round 完整性
        if (answeredInRound < roundId) revert StalePrice();
        
        return uint256(price);
    }
    
    /// @notice 计算认购所需的总 ETH（认购金额 + 固定费用）
    /// @dev targetUSD 需要与 Chainlink 价格精度一致（8位小数），如 1000 USD = 1000_00000000
    function getRequiredETH() public view returns (uint256) {
        uint256 ethPrice = getETHPrice();
        return (targetUSD * 10**18) / ethPrice + FIXED_FEE;
    }

    /// @notice 计算认购金额对应的 ETH（不含固定费用）
    /// @dev targetUSD 需要与 Chainlink 价格精度一致（8位小数），如 1000 USD = 1000_00000000
    function getBaseETH() public view returns (uint256) {
        uint256 ethPrice = getETHPrice();
        return (targetUSD * 10**18) / ethPrice;
    }
    
    function calculateTokenAmount(uint256 n) public pure returns (uint256) {
        if (n == 0 || n > NORMAL_SUBSCRIPTIONS) revert InvalidSubscriptionNumber();
        unchecked {
            return FIRST_TERM - (n - 1) * COMMON_DIFF;
        }
    }
    
    function hasSubscribed(address user) public view returns (bool) {
        uint256 subId = userSubscription[user];
        if (subId == 0) return false;
        return !subscriptions[subId].withdrawn;
    }
    
    /// @notice 估算提取时需要处理的前序订单数量
    function estimatePendingBefore(address user) public view returns (uint256 count) {
        uint256 subId = userSubscription[user];
        if (subId == 0) return 0;
        
        for (uint256 i = nextExecuteId; i < subId; ) {
            Subscription storage sub = subscriptions[i];
            if (!sub.executed && !sub.withdrawn && block.timestamp >= sub.timestamp + lockPeriod) {
                unchecked { ++count; }
            }
            unchecked { ++i; }
        }
    }
    
    /// @notice 获取认购状态
    function getSubscriptionStatus(address user) external view returns (
        uint256 subscriptionId,
        uint256 amount,
        uint256 tokenAmount,
        uint256 timestamp,
        uint256 unlockTime,
        bool canWithdraw,
        bool canClaim,
        bool executed,
        bool withdrawn,
        address referrer,
        uint256 pendingBefore,
        uint256 nftId
    ) {
        subscriptionId = userSubscription[user];
        if (subscriptionId == 0) {
            return (0, 0, 0, 0, 0, false, false, false, false, address(0), 0, 0);
        }

        Subscription storage sub = subscriptions[subscriptionId];
        amount = sub.baseAmount;  // 认购的 ETH 金额（不含已转入基金池的 0.02 ETH）
        tokenAmount = sub.tokenAmount;
        timestamp = sub.timestamp;
        unlockTime = sub.timestamp + lockPeriod;
        executed = sub.executed;
        withdrawn = sub.withdrawn;
        referrer = sub.referrer;
        nftId = sub.nftId;

        canWithdraw = !executed && !withdrawn && block.timestamp < unlockTime;
        canClaim = !executed && !withdrawn && block.timestamp >= unlockTime;
        pendingBefore = estimatePendingBefore(user);
    }
    
    /// @notice 获取预售统计
    function getPresaleStats() external view returns (
        uint256 total,
        uint256 subscribed,
        uint256 remaining,
        uint256 executed,
        uint256 currentTokenReward,
        uint256 currentPrice
    ) {
        total = NORMAL_SUBSCRIPTIONS;
        subscribed = totalSubscriptions;
        unchecked {
            remaining = totalSubscriptions >= NORMAL_SUBSCRIPTIONS ? 0 : NORMAL_SUBSCRIPTIONS - totalSubscriptions;
            executed = nextExecuteId > 1 ? nextExecuteId - 1 : 0;
        }
        
        if (executedCount < NORMAL_SUBSCRIPTIONS) {
            unchecked {
                currentTokenReward = calculateTokenAmount(executedCount + 1);
            }
        }
        
        currentPrice = getRequiredETH();
    }

    // ============================================
    // External Functions
    // ============================================
    
    /// @notice 认购
    /// @param referrer 推荐人地址（必填，必须是已认购地址或国库池地址）
    function subscribe(address referrer) external payable nonReentrant whenNotPaused whenNotEnded {
        if (userSubscription[msg.sender] != 0) revert AlreadySubscribed();
        
        // 邀请码必填：必须是已认购地址或国库池地址
        if (referrer == address(0)) revert InvalidReferrer();
        if (referrer != treasury && !hasSubscribed(referrer)) {
            revert InvalidReferrer();
        }
        
        uint256 baseETH = getBaseETH();      // targetUSD 等值 ETH
        uint256 requiredETH = baseETH + FIXED_FEE;  // 总计 = baseETH + 0.02 ETH
        if (msg.value < requiredETH) revert InsufficientETH();
        
        uint256 excess;
        unchecked {
            excess = msg.value - requiredETH;
        }
        if (excess > 0) {
            (bool refundSuccess, ) = payable(msg.sender).call{value: excess}("");
            if (!refundSuccess) revert RefundFailed();
        }

        // 0.02 ETH 立即转入基金池
        (bool fundSuccess, ) = payable(fundPool).call{value: FIXED_FEE}("");
        if (!fundSuccess) revert TransferFailed();
        
        uint256 subscriptionId;
        unchecked {
            nextSubscriptionId++;
            subscriptionId = nextSubscriptionId;
            totalSubscriptions++;
        }
        
        // 代币数量在 claim 时按执行顺序动态计算（撤销会释放名额）
        subscriptions[subscriptionId] = Subscription({
            subscriber: msg.sender,
            timestamp: uint48(block.timestamp),
            executed: false,
            withdrawn: false,
            referrer: referrer,
            nftId: 0,
            baseAmount: uint128(baseETH),
            tokenAmount: 0
        });
        
        userSubscription[msg.sender] = subscriptionId;
        
        emit Subscribed(subscriptionId, msg.sender, requiredETH, 0, referrer);
    }
    
    /// @notice 撤销认购（锁定期内）
    function withdraw() external nonReentrant {
        uint256 subscriptionId = userSubscription[msg.sender];
        if (subscriptionId == 0) revert NoSubscription();
        
        Subscription storage sub = subscriptions[subscriptionId];
        if (sub.executed) revert AlreadyExecuted();
        if (sub.withdrawn) revert AlreadyWithdrawn();
        if (block.timestamp >= sub.timestamp + lockPeriod) revert LockPeriodEnded();
        
        sub.withdrawn = true;
        delete userSubscription[msg.sender];  // 清零，允许重新认购
        totalSubscriptions--;  // 释放名额

        // 退款金额 = baseAmount（0.02 ETH 已在认购时转入基金池，不退）
        uint256 refundAmount = sub.baseAmount;
        (bool success, ) = payable(msg.sender).call{value: refundAmount}("");
        if (!success) revert TransferFailed();

        emit Withdrawn(subscriptionId, msg.sender, refundAmount);
    }
    
    /// @notice 按顺序执行从 nextExecuteId 到 endId（含）的所有未执行订单
    function _executePending(uint256 endId) internal {
        while (nextExecuteId <= endId) {
            Subscription storage sub = subscriptions[nextExecuteId];
            if (!sub.executed && !sub.withdrawn) {
                _doExecute(nextExecuteId);
            }
            unchecked { ++nextExecuteId; }
        }
    }

    /// @notice 提取代币和NFT（锁定期后）
    /// @dev 会自动按顺序处理前面未执行的订单
    /// @dev 如果 Gas 不足以处理所有前序订单，会直接 revert
    function claim() external nonReentrant {
        uint256 subscriptionId = userSubscription[msg.sender];
        if (subscriptionId == 0) revert NoSubscription();

        Subscription storage mySub = subscriptions[subscriptionId];
        if (mySub.executed) revert AlreadyExecuted();
        if (mySub.withdrawn) revert AlreadyWithdrawn();
        if (block.timestamp < mySub.timestamp + lockPeriod) revert StillLocked();

        // 计算需要处理的前序订单数量（复用 view 函数）
        uint256 pendingCount = estimatePendingBefore(msg.sender);

        // 预估所需 Gas：(前序订单数 + 自己) * 单次消耗 + 缓冲
        uint256 requiredGas = (pendingCount + 1) * GAS_PER_EXECUTE + 50000;

        // Gas 不足，提前失败
        if (gasleft() < requiredGas) {
            revert InsufficientGas(requiredGas, gasleft());
        }

        // 按顺序执行到自己（含自己）
        _executePending(subscriptionId);
    }
    
    /// @notice 执行单个认购（内部函数）
    /// @dev 遵循 Checks-Effects-Interactions 模式
    function _doExecute(uint256 subscriptionId) internal {
        Subscription storage sub = subscriptions[subscriptionId];
        
        // === Checks ===
        if (sub.executed || sub.withdrawn) return;
        
        // 缓存需要的值（减少 SLOAD）
        address subscriber = sub.subscriber;
        address referrer = sub.referrer;
        uint256 baseAmount = sub.baseAmount;

        // === Effects（先修改所有状态）===
        sub.executed = true;

        // 动态计算代币：按执行顺序分配，撤销的名额不占位
        unchecked { executedCount++; }
        uint256 tokenAmount = 0;
        if (executedCount <= NORMAL_SUBSCRIPTIONS) {
            tokenAmount = calculateTokenAmount(executedCount);
        }
        sub.tokenAmount = uint128(tokenAmount);

        // === Interactions（所有外部调用放最后）===

        // 1. ETH 转账 → 认购池（0.02 ETH 已在认购时转入基金池）
        (bool subscribePoolSuccess, ) = payable(subscribePool).call{value: baseAmount}("");
        if (!subscribePoolSuccess) revert TransferFailed();

        // 2. 代币转账和推荐奖励（仅前 NORMAL_SUBSCRIPTIONS 个有代币）
        if (tokenAmount > 0) {
            // 计算推荐奖励
            uint256 referralReward;
            unchecked {
                referralReward = (tokenAmount * REFERRAL_RATE) / 100;
            }

            // 代币转账 → 用户
            if (!xToken.transfer(subscriber, tokenAmount)) revert TransferFailed();

            // 推荐奖励
            if (referrer != address(0) && referrer != treasury && hasSubscribed(referrer)) {
                if (!xToken.transfer(referrer, referralReward)) revert TransferFailed();
                emit ReferralReward(referrer, subscriber, referralReward);
            } else {
                // 推荐人是国库或已撤销时，奖励转入国库
                if (!xToken.transfer(treasury, referralReward)) revert TransferFailed();
            }
        }

        // 3. NFT 铸造（超募也铸造）
        uint32 nftId = mxNFT.mint(subscriber);
        sub.nftId = nftId;

        emit Executed(subscriptionId, subscriber, tokenAmount, nftId);
    }

    // ============================================
    // Admin Functions
    // ============================================
    
    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
    }
    
    function endPresale() external {
        if (msg.sender != tokenAdmin) revert NotTokenAdmin();
        if (ended) revert AlreadyEndedError();

        // 最后一个认购者必须已过锁定期，确保所有人都无法再撤销
        if (nextSubscriptionId > 0) {
            Subscription storage lastSub = subscriptions[nextSubscriptionId];
            if (block.timestamp < lastSub.timestamp + lockPeriod) revert StillLocked();
        }

        ended = true;

        // 帮所有未领取的用户自动执行 claim
        _executePending(nextSubscriptionId);

        // 剩余代币转入代币管理地址
        uint256 remaining = xToken.balanceOf(address(this));
        if (remaining > 0) {
            if (!xToken.transfer(tokenAdmin, remaining)) revert TransferFailed();
        }

        emit PresaleEndedEvent(totalSubscriptions, remaining);
    }
    
    
    function emergencyWithdraw() external onlyOwner {
        uint256 balance = address(this).balance;
        if (balance > 0) {
            (bool success, ) = payable(owner()).call{value: balance}("");
            if (!success) revert TransferFailed();
        }
    }
    
    receive() external payable {
        revert UseSubscribeFunction();
    }
}

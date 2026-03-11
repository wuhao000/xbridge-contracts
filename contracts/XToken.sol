// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";

/**
 * @title X Token
 * @notice XBridge社区治理代币
 * @custom:version 1.0.0
 * @dev ERC20代币，固定总量1024万个，支持暂停功能（由tokenAdmin多签执��）
 *
 * 代币分配（在构造函数中一次性完成）：
 * - 80% (8,192,000) 认购合约（用于认购赠送）
 * - 10% (1,024,000) 激励池
 * - 10% (1,024,000) 国库
 *
 * Gas优化：
 * - Custom Errors 替代 require 字符串
 */
contract XToken is ERC20Pausable {
    // Custom Errors
    error Token_InvalidTreasury();
    error Token_InvalidIncentivePool();
    error Token_InvalidSubscribeContract();
    error Token_InvalidTokenAdmin();
    error Token_NotTokenAdmin();

    /// @notice 合约版本号
    uint256 public constant VERSION = 1;

    /// @notice 总供应量：1024万个（18位小数）
    uint256 public constant TOTAL_SUPPLY = 10_240_000 * 10**18;
    
    /// @notice 国库地址（不可变）
    address public immutable treasury;
    
    /// @notice 激励池地址（不可变）
    address public immutable incentivePool;
    
    /// @notice 认购合约地址（不可变）
    address public immutable subscribeContract;

    /// @notice 代币管理地址（多签钱包，控制暂停/恢复）
    address public immutable tokenAdmin;

    modifier onlyTokenAdmin() {
        if (msg.sender != tokenAdmin) revert Token_NotTokenAdmin();
        _;
    }

    /**
     * @notice 构造函数 - 铸造并分配全部代币
     * @param _treasury 国库池地址（多签钱包）
     * @param _incentivePool 激励池地址（多签钱包）
     * @param _subscribeContract 认购合约地址
     * @param _tokenAdmin 代币管理地址（多签钱包，控制暂停）
     */
    constructor(
        address _treasury,
        address _incentivePool,
        address _subscribeContract,
        address _tokenAdmin
    ) ERC20("X", "X") {
        if (_treasury == address(0)) revert Token_InvalidTreasury();
        if (_incentivePool == address(0)) revert Token_InvalidIncentivePool();
        if (_subscribeContract == address(0)) revert Token_InvalidSubscribeContract();
        if (_tokenAdmin == address(0)) revert Token_InvalidTokenAdmin();

        treasury = _treasury;
        incentivePool = _incentivePool;
        subscribeContract = _subscribeContract;
        tokenAdmin = _tokenAdmin;

        // 10% 国库
        _mint(_treasury, TOTAL_SUPPLY * 10 / 100);
        // 10% 激励池
        _mint(_incentivePool, TOTAL_SUPPLY * 10 / 100);
        // 80% 认购合约
        _mint(_subscribeContract, TOTAL_SUPPLY * 80 / 100);
    }

    /// @notice 暂停所有代币转账（由tokenAdmin多签执行）
    function pause() external onlyTokenAdmin {
        _pause();
    }

    /// @notice 恢复代币转账（由tokenAdmin多签执行）
    function unpause() external onlyTokenAdmin {
        _unpause();
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title Mock Price Feed
 * @notice 模拟 Chainlink ETH/USD 价格预言机，用于测试
 */
contract MockPriceFeed {
    int256 private _price;
    uint8 private _decimals;

    constructor(int256 initialPrice, uint8 decimals_) {
        _price = initialPrice;
        _decimals = decimals_;
    }

    function latestRoundData() external view returns (
        uint80 roundId,
        int256 answer,
        uint256 startedAt,
        uint256 updatedAt,
        uint80 answeredInRound
    ) {
        return (
            1,
            _price,
            block.timestamp,
            block.timestamp,
            1
        );
    }

    function decimals() external view returns (uint8) {
        return _decimals;
    }

    // 测试辅助函数：设置价格
    function setPrice(int256 newPrice) external {
        _price = newPrice;
    }
}

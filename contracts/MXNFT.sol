// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title MX NFT
 * @notice MacroX眼镜预售凭证NFT
 * @custom:version 1.0.0
 * @dev ERC721 NFT，无供应量上限（支持超募）
 * 
 * NFT编号：从 1 开始递增
 * 只有认购合约可以铸造
 * 
 * Gas优化：
 * - 移除 ERC721Enumerable，节省约 100,000 gas/mint
 * - Custom Errors 替代 require 字符串
 * - unchecked 用于安全运算
 * - 使用 _mint 而非 _safeMint
 */
contract MXNFT is ERC721, Ownable {
    // Custom Errors
    error NFT_InvalidSubscribeContract();
    error NFT_InvalidBurner();
    error NFT_InvalidTokenAdmin();
    error NFT_OnlySubscribeContract();
    error NFT_OnlyBurner();
    error NFT_OnlyTokenAdmin();

    /// @notice 合约版本号
    uint256 public constant VERSION = 1;

    /// @notice 当前铸造数量（公开，方便查询）
    uint32 public tokenIdCounter;

    /// @notice 认购合约地址（不可变）
    address public immutable subscribeContract;

    /// @notice 代币管理地址（多签钱包，控制burner修改）
    address public immutable tokenAdmin;

    /// @notice 销毁执行者地址（后端钱包，可由tokenAdmin修改）
    address public burner;

    event NFTBurned(uint256 indexed tokenId, address indexed owner);
    event BurnerUpdated(address indexed oldBurner, address indexed newBurner);

    /**
     * @notice 构造函数
     * @param _subscribeContract 认购合约地址
     * @param _burner 销毁执行者地址（后端钱包）
     * @param _tokenAdmin 代币管理地址（多签钱包）
     */
    constructor(address _subscribeContract, address _burner, address _tokenAdmin) ERC721("MacroX", "MX") Ownable(msg.sender) {
        if (_subscribeContract == address(0)) revert NFT_InvalidSubscribeContract();
        if (_burner == address(0)) revert NFT_InvalidBurner();
        if (_tokenAdmin == address(0)) revert NFT_InvalidTokenAdmin();
        subscribeContract = _subscribeContract;
        burner = _burner;
        tokenAdmin = _tokenAdmin;
    }

    /**
     * @notice 铸造NFT
     * @dev 只有认购合约可以调用，使用 _mint 而非 _safeMint 节省 Gas
     * @param to 接收者地址
     * @return tokenId 铸造的tokenId
     */
    function mint(address to) external returns (uint32) {
        if (msg.sender != subscribeContract) revert NFT_OnlySubscribeContract();
        
        unchecked {
            ++tokenIdCounter;
        }
        
        // 使用 _mint 而非 _safeMint，节省约 2000 gas
        _mint(to, tokenIdCounter);
        
        return tokenIdCounter;
    }

    /**
     * @notice 销毁 NFT（用户提交邮寄地址后，后端自动调用）
     * @dev 仅 burner 地址可调用
     * @param tokenId 要销毁的 NFT ID
     */
    function burn(uint32 tokenId) external {
        if (msg.sender != burner) revert NFT_OnlyBurner();
        address owner = ownerOf(tokenId);
        _burn(tokenId);
        emit NFTBurned(tokenId, owner);
    }

    /**
     * @notice 获取当前铸造数量
     */
    function currentSupply() external view returns (uint32) {
        return tokenIdCounter;
    }
    
    /**
     * @notice 获取总供应量
     */
    function totalSupply() external view returns (uint32) {
        return tokenIdCounter;
    }

    /**
     * @notice 修改销毁执行者地址（由tokenAdmin多签执行）
     * @param _newBurner 新的销毁执行者地址
     */
    function setBurner(address _newBurner) external {
        if (msg.sender != tokenAdmin) revert NFT_OnlyTokenAdmin();
        if (_newBurner == address(0)) revert NFT_InvalidBurner();
        address oldBurner = burner;
        burner = _newBurner;
        emit BurnerUpdated(oldBurner, _newBurner);
    }
}

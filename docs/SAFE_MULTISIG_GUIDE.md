# Safe 多签操作指南

## 合约地址

- **Subscribe 合约**: `0xc7a47836a40c8BB20A228c9532e947394B96a3df`
- **TokenAdmin 多签**: `0xA6019387FCe40A2D9104E42eAf3F3Ff7b3E3B747`
- **MXNFT 合约**: 需要通过 Subscribe 合约的 `mxNFT()` 函数查询

## 操作一：结束预售（endPresale）

### 前置条件检查

在执行前，请先确认：

1. 最后一个认购者已过锁定期
2. 预售未结束（`ended = false`）
3. 使用 TokenAdmin 多签钱包操作

### 方法 1：通过 Safe Web UI

1. 访问 Safe 钱包：https://app.safe.global/
2. 切换到 Sepolia 测试网
3. 选择 TokenAdmin 钱包：`0xA6019387FCe40A2D9104E42eAf3F3Ff7b3E3B747`
4. 点击 **New Transaction** → **Contract Interaction**
5. 填写信息：
   - **Contract Address**: `0xc7a47836a40c8BB20A228c9532e947394B96a3df`
   - **ABI**: 粘贴 `contracts/abi/Subscribe-Admin.json` 的内容
   - **Method**: 选择 `endPresale()`
   - **Value**: `0`
6. 点击 **Review** → **Submit**
7. 等待其他签名者确认并执行

### 方法 2：通过 Transaction Builder

1. 在 Safe 中选择 **Apps** → **Transaction Builder**
2. 点击 **Add Transaction**
3. 填写信息：
   - **To**: `0xc7a47836a40c8BB20A228c9532e947394B96a3df`
   - **Value**: `0`
   - **Data (Hex encoded)**: `0x8d8f2adb`
4. 点击 **Create Batch** → **Send Batch**
5. 等待签名和执行

### 函数说明

```solidity
function endPresale() external
```

**功能**：
- 结束预售
- 自动执行所有未领取的订单（铸造 NFT + 转账代币）
- 将剩余代币转入 TokenAdmin 地址

**Gas 估算**：
- 基础 Gas: ~100,000
- 每个未领取订单: ~300,000
- 建议 Gas Limit: `100000 + 300000 * 未领取订单数`

**事件**：
```solidity
event PresaleEndedEvent(uint256 totalSubscriptions, uint256 remainingTokens)
```

---

## 操作二：更换 Burner 地址（setBurner）

### 步骤 1：获取 MXNFT 合约地址

#### 方法 A：通过 Etherscan

1. 访问 Subscribe 合约：https://sepolia.etherscan.io/address/0xc7a47836a40c8BB20A228c9532e947394B96a3df
2. 点击 **Read Contract**
3. 找到 `mxNFT()` 函数并点击 **Query**
4. 复制返回的地址

#### 方法 B：通过 ethers.js

```javascript
const provider = new ethers.JsonRpcProvider("https://sepolia.infura.io/v3/YOUR_KEY")
const subscribeContract = new ethers.Contract(
  "0xc7a47836a40c8BB20A228c9532e947394B96a3df",
  ["function mxNFT() view returns (address)"],
  provider
)
const mxNFTAddress = await subscribeContract.mxNFT()
console.log("MXNFT Address:", mxNFTAddress)
```

### 步骤 2：执行 setBurner

#### 方法 1：通过 Safe Web UI

1. 访问 Safe 钱包并选择 TokenAdmin 多签
2. 点击 **New Transaction** → **Contract Interaction**
3. 填写信息：
   - **Contract Address**: MXNFT 合约地址（从步骤 1 获取）
   - **ABI**: 粘贴 `contracts/abi/MXNFT-Admin.json` 的内容
   - **Method**: 选择 `setBurner(address)`
   - **_newBurner**: 输入新的 burner 地址
   - **Value**: `0`
4. 点击 **Review** → **Submit**
5. 等待其他签名者确认并执行

#### 方法 2：通过 Transaction Builder

1. 在 Safe 中选择 **Apps** → **Transaction Builder**
2. 点击 **Add Transaction**
3. 填写信息：
   - **To**: MXNFT 合约地址
   - **Value**: `0`
   - **Data (Hex encoded)**: 使用下面的脚本生成

**生成调用数据**：

```javascript
const ethers = require('ethers')

// 新的 burner 地址
const newBurner = "0x新Burner地址"

// 编码函数调用
const iface = new ethers.Interface([
  "function setBurner(address _newBurner)"
])
const data = iface.encodeFunctionData("setBurner", [newBurner])

console.log("Transaction Data:", data)
// 输出示例: 0x9d4941c0000000000000000000000000新地址的40个十六进制字符
```

4. 将生成的 data 粘贴到 **Data** 字段
5. 点击 **Create Batch** → **Send Batch**

### 函数说明

```solidity
function setBurner(address _newBurner) external
```

**功能**：
- 更换 NFT 销毁执行者地址
- 只有 TokenAdmin 可以调用
- 新地址不能是零地址

**参数**：
- `_newBurner`: 新的 burner 地址

**事件**：
```solidity
event BurnerUpdated(address indexed oldBurner, address indexed newBurner)
```

---

## 常见问题

### Q1: 如何查看当前状态？

访问 Etherscan 的 Read Contract 页面：
- Subscribe: https://sepolia.etherscan.io/address/0xc7a47836a40c8BB20A228c9532e947394B96a3df#readContract
- 查看 `ended`、`totalSubscriptions`、`nextSubscriptionId` 等状态

### Q2: endPresale 失败怎么办？

可能原因：
1. **StillLocked**: 最后一个认购者还在锁定期内，需要等待
2. **AlreadyEndedError**: 预售已经结束
3. **NotTokenAdmin**: 不是 TokenAdmin 多签调用
4. **Gas 不足**: 增加 Gas Limit

### Q3: 如何验证交易是否成功？

1. 在 Etherscan 查看交易状态
2. 检查事件日志：
   - `endPresale`: 查看 `PresaleEndedEvent` 事件
   - `setBurner`: 查看 `BurnerUpdated` 事件
3. 调用合约的 view 函数确认状态变更

### Q4: 可以撤销操作吗？

**这两个操作都是不可逆的：
- `endPresale`: 一旦执行，预售永久结束
- `setBurner`: 可以再次调用更换为其他地址

---

## 安全检查清单

执行前请确认：

- [ ] 使用正确的多签钱包（TokenAdmin）
- [ ] 合约地址正确无误
- [ ] 函数参数正确（setBurner 的新地址）
- [ ] 已达到多签阈值要求
- [ ] Gas Limit 设置充足
- [ ] 在测试网验证过流程

---

## 附录：函数选择器

```
endPresale()        : 0x8d8f2adb
setBurner(address)  : 0x9d4941c0
```

## 联系方式

如有问题，请联系技术团队。

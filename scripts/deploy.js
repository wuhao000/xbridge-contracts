const { ethers } = require("hardhat");
const fs = require("fs");
const YAML = require("yaml");

// 加载 YAML 配置
function loadConfig() {
  try {
    const configFile = fs.readFileSync("./config.yml", "utf8");
    return YAML.parse(configFile);
  } catch (error) {
    console.error("Error: Cannot load config.yml");
    throw error;
  }
}

async function main() {
  console.log("Starting deployment...\n");

  const [deployer] = await ethers.getSigners();
  console.log("Deploying contracts with account:", deployer.address);
  console.log("Account balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH\n");

  // 从 config.yml 读取配置
  const yamlConfig = loadConfig();
  const network = hre.network.name;
  const networkConfig = yamlConfig.networks?.[network] || {};
  const deployConfig = yamlConfig.deploy || {};

  // Price Feed 从网络配置中读取
  const priceFeed = networkConfig.price_feed;
  if (!priceFeed) {
    console.error(`Error: price_feed not configured for network: ${network}`);
    process.exit(1);
  }

  // 校验 5 个多签地址：必填且互不相同
  const wallets = {
    treasury: deployConfig.treasury,
    incentive_pool: deployConfig.incentive_pool,
    subscribe_pool: deployConfig.subscribe_pool,
    fund_pool: deployConfig.fund_pool,
    token_admin: deployConfig.token_admin,
  };

  const missing = Object.entries(wallets).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length > 0) {
    console.error(`Error: 以下多签地址未配置: ${missing.join(", ")}`);
    console.error("请在 config.yml 的 deploy 部分填写所有 5 个多签钱包地址");
    process.exit(1);
  }

  const addresses = Object.values(wallets).map(a => a.toLowerCase());
  const unique = new Set(addresses);
  if (unique.size !== addresses.length) {
    console.error("Error: 5 个多签钱包地址必须互不相同");
    process.exit(1);
  }

  const config = {
    // Chainlink ETH/USD Price Feed (从网络配置读取)
    priceFeed: priceFeed,
    treasury: wallets.treasury,
    incentivePool: wallets.incentive_pool,
    subscribePool: wallets.subscribe_pool,
    fundPool: wallets.fund_pool,
    tokenAdmin: wallets.token_admin,
    targetUSD: deployConfig.target_usd,
    lockPeriod: deployConfig.lock_period,
  };

  if (!config.targetUSD || !config.lockPeriod) {
    console.error("Error: target_usd 和 lock_period 必须配置");
    process.exit(1);
  }

  console.log("Configuration:");
  console.log("- Price Feed:", config.priceFeed);
  console.log("- Treasury (国库池):", config.treasury);
  console.log("- IncentivePool (激励池):", config.incentivePool);
  console.log("- SubscribePool (认购池):", config.subscribePool);
  console.log("- FundPool (基金池):", config.fundPool);
  console.log("- TokenAdmin (代币管理):", config.tokenAdmin);
  console.log("- TargetUSD (认购金额):", config.targetUSD, "USD");
  console.log("- LockPeriod (确认时间):", config.lockPeriod, "分钟");
  console.log("");

  // 自动生成 burner 钱包（用于自动化 NFT 销毁）
  const burnerWallet = ethers.Wallet.createRandom();
  console.log("🔑 Generated Burner Wallet:");
  console.log("   Address:", burnerWallet.address);
  console.log("   Private Key:", burnerWallet.privateKey);
  console.log("   ⚠️  请妥善保存此私钥，后续自动销毁 NFT 需要使用\n");

  // Deploy Subscribe (automatically creates XToken and MXNFT)
  console.log("Deploying Subscribe contract...");
  console.log("(This will automatically create XToken and MXNFT contracts)\n");
  
  const Subscribe = await ethers.getContractFactory("Subscribe");
  const subscribe = await Subscribe.deploy(
    config.priceFeed,
    config.treasury,
    config.incentivePool,
    config.subscribePool,
    config.fundPool,
    config.tokenAdmin,
    burnerWallet.address,
    config.targetUSD * 10 ** 8,
    config.lockPeriod * 60
  );
  await subscribe.waitForDeployment();
  const subscribeAddress = await subscribe.getAddress();
  console.log("✓ Subscribe deployed to:", subscribeAddress);

  // Get XToken and MXNFT addresses from Subscribe contract
  const xTokenAddress = await subscribe.xToken();
  const mxNFTAddress = await subscribe.mxNFT();
  console.log("✓ XToken created at:", xTokenAddress);
  console.log("✓ MXNFT created at:", mxNFTAddress);

  // Verify deployment
  console.log("\nVerifying deployment...");
  
  const XToken = await ethers.getContractFactory("XToken");
  const xToken = XToken.attach(xTokenAddress);
  
  const treasuryBalance = await xToken.balanceOf(config.treasury);
  const incentiveBalance = await xToken.balanceOf(config.incentivePool);
  const subscribeBalance = await xToken.balanceOf(subscribeAddress);
  
  console.log("✓ Treasury (国库池) balance:", ethers.formatEther(treasuryBalance), "X (10%)");
  console.log("✓ IncentivePool (激励池) balance:", ethers.formatEther(incentiveBalance), "X (10%)");
  console.log("✓ Subscribe contract balance:", ethers.formatEther(subscribeBalance), "X (80%)");

  // Output deployment info
  console.log("\n" + "=".repeat(60));
  console.log("🎉 DEPLOYMENT COMPLETE!");
  console.log("=".repeat(60));
  console.log("\nContract Addresses:");
  console.log(`  Subscribe: ${subscribeAddress}`);
  console.log(`  XToken:    ${xTokenAddress}`);
  console.log(`  MXNFT:     ${mxNFTAddress}`);
  console.log("\nMultisig Wallets:");
  console.log(`  Treasury (国库池):      ${config.treasury}`);
  console.log(`  IncentivePool (激励池): ${config.incentivePool}`);
  console.log(`  SubscribePool (认购池): ${config.subscribePool}`);
  console.log(`  FundPool (基金池):      ${config.fundPool}`);
  console.log(`  TokenAdmin (代币管理):  ${config.tokenAdmin}`);
  console.log("\n⚠️  Update these in:");
  console.log("  - frontend/js/web3.js CONFIG.CONTRACTS");
  console.log("  - backend/.env");
  console.log("=".repeat(60));

  // Return addresses for testing
  return {
    subscribe: subscribeAddress,
    xToken: xTokenAddress,
    mxNFT: mxNFTAddress,
    config
  };
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

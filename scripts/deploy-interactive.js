const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");
const YAML = require("yaml");
const readline = require("readline");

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

// 创建 readline 接口
function createRL() {
  return readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
}

// 交互式提问
async function question(prompt, defaultValue = "") {
  const rl = createRL();
  return new Promise((resolve) => {
    const displayPrompt = defaultValue ? `${prompt} [${defaultValue}]: ` : `${prompt}: `;
    rl.question(displayPrompt, (answer) => {
      rl.close();
      resolve(answer.trim() || defaultValue);
    });
  });
}

// 交互式选择网络
async function selectNetwork(yamlConfig) {
  const networks = Object.keys(yamlConfig.networks || {}).filter(n => n !== "hardhat" && n !== "localhost");
  
  if (networks.length === 0) {
    console.error("❌ 未配置任何网络，请检查 config.yml");
    process.exit(1);
  }

  console.log("📡 可用网络:");
  networks.forEach((net, idx) => {
    const isDefault = net === "sepolia" ? " (默认)" : "";
    console.log(`   ${idx + 1}. ${net}${isDefault}`);
  });
  console.log("");

  const defaultIdx = networks.indexOf("sepolia");
  const defaultChoice = defaultIdx >= 0 ? String(defaultIdx + 1) : "1";
  
  const choice = await question("选择网络", defaultChoice);
  const idx = parseInt(choice) - 1;
  
  if (idx < 0 || idx >= networks.length) {
    console.error("❌ 无效的选择");
    process.exit(1);
  }

  return networks[idx];
}

// 交互式读取私钥（隐藏输入）
async function readPrivateKey() {
  return new Promise((resolve) => {
    const rl = createRL();

    // 隐藏输入
    process.stdout.write("请输入私钥 (不带0x前缀): ");
    
    let privateKey = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");

    const onData = (char) => {
      if (char === "\n" || char === "\r" || char === "\u0004") {
        process.stdin.setRawMode(false);
        process.stdin.removeListener("data", onData);
        process.stdout.write("\n");
        rl.close();
        resolve(privateKey);
      } else if (char === "\u0003") {
        // Ctrl+C
        process.exit();
      } else if (char === "\u007F" || char === "\b") {
        // Backspace
        if (privateKey.length > 0) {
          privateKey = privateKey.slice(0, -1);
          process.stdout.clearLine(0);
          process.stdout.cursorTo(0);
          process.stdout.write("请输入私钥 (不带0x前缀): " + "*".repeat(privateKey.length));
        }
      } else {
        privateKey += char;
        process.stdout.write("*");
      }
    };

    process.stdin.on("data", onData);
  });
}

// 验证私钥格式
function isValidPrivateKey(key) {
  if (!key || typeof key !== "string") return false;
  const cleanKey = key.startsWith("0x") ? key.slice(2) : key;
  return /^[0-9a-fA-F]{64}$/.test(cleanKey);
}

// 加载合约 ABI 和 Bytecode
function loadContract(name) {
  const artifactPath = path.join(__dirname, `../artifacts/contracts/${name}.sol/${name}.json`);
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  return {
    abi: artifact.abi,
    bytecode: artifact.bytecode
  };
}

async function main() {
  console.log("\n" + "=".repeat(60));
  console.log("🚀 XBridge 合约部署工具（交互式）");
  console.log("=".repeat(60) + "\n");

  // 加载配置
  const yamlConfig = loadConfig();
  
  // 交互式选择网络
  const network = await selectNetwork(yamlConfig);
  const networkConfig = yamlConfig.networks[network];
  
  console.log(`\n✅ 已选择网络: ${network}`);
  console.log(`🔗 RPC URL: ${networkConfig.rpc_url}\n`);

  // 输入私钥
  console.log("⚠️  需要输入私钥来签名交易\n");
  const privateKey = await readPrivateKey();
  
  if (!isValidPrivateKey(privateKey)) {
    console.error("\n❌ 私钥格式无效！应为64位十六进制字符");
    process.exit(1);
  }

  // 创建 provider 和 signer
  const provider = new ethers.JsonRpcProvider(networkConfig.rpc_url);
  const signer = new ethers.Wallet(privateKey, provider);

  const deployerAddress = await signer.getAddress();
  const balance = await provider.getBalance(deployerAddress);

  console.log("\n👛 部署账户:", deployerAddress);
  console.log("💰 账户余额:", ethers.formatEther(balance), "ETH\n");

  if (balance < ethers.parseEther("0.01")) {
    console.error("❌ 余额不足！部署至少需要 0.01 ETH");
    process.exit(1);
  }

  // 部署配置
  const deployConfig = yamlConfig.deploy || {};
  
  // Price Feed 从网络配置中读取
  const priceFeed = networkConfig.price_feed;
  if (!priceFeed) {
    console.error(`❌ 未配置 ${network} 网络的 price_feed 地址`);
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
    console.error(`❌ 以下多签地址未配置: ${missing.join(", ")}`);
    console.error("   请在 config.yml 的 deploy 部分填写所有 5 个多签钱包地址");
    process.exit(1);
  }

  const addresses = Object.values(wallets).map(a => a.toLowerCase());
  const unique = new Set(addresses);
  if (unique.size !== addresses.length) {
    console.error("❌ 5 个多签钱包地址必须互不相同");
    process.exit(1);
  }

  const config = {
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
    console.error("❌ target_usd 和 lock_period 必须配置");
    process.exit(1);
  }

  console.log("📋 部署配置:");
  console.log("   - Price Feed:", config.priceFeed);
  console.log("   - Treasury (国库池):", config.treasury);
  console.log("   - IncentivePool (激励池):", config.incentivePool);
  console.log("   - SubscribePool (认购池):", config.subscribePool);
  console.log("   - FundPool (基金池):", config.fundPool);
  console.log("   - TokenAdmin (代币管理):", config.tokenAdmin);
  console.log("   - TargetUSD (认购金额):", config.targetUSD, "USD");
  console.log("   - LockPeriod (确认时间):", config.lockPeriod, "分钟");
  console.log("");

  // 确认部署
  const confirmAnswer = await question("确认部署? (y/n)", "y");
  if (confirmAnswer.toLowerCase() !== "y" && confirmAnswer.toLowerCase() !== "yes") {
    console.log("\n❌ 部署已取消");
    process.exit(0);
  }

  console.log("\n⏳ 正在部署合约...\n");

  // 加载合约
  const subscribeContract = loadContract("Subscribe");
  
  // 自动生成 burner 钱包（用于自动化 NFT 销毁）
  const burnerWallet = ethers.Wallet.createRandom();
  console.log("🔑 Generated Burner Wallet:");
  console.log("   Address:", burnerWallet.address);
  console.log("   Private Key:", burnerWallet.privateKey);
  console.log("   ⚠️  请妥善保存此私钥，后续自动销毁 NFT 需要使用\n");

  // 创建合约工厂
  const SubscribeFactory = new ethers.ContractFactory(
    subscribeContract.abi,
    subscribeContract.bytecode,
    signer
  );

  // 部署 Subscribe 合约
  const subscribe = await SubscribeFactory.deploy(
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
  
  console.log("📝 交易已发送，等待确认...");
  console.log("   TX Hash:", subscribe.deploymentTransaction().hash);
  
  await subscribe.waitForDeployment();
  const subscribeAddress = await subscribe.getAddress();
  
  console.log("\n✅ Subscribe 部署成功:", subscribeAddress);

  // 获取子合约地址
  const xTokenAddress = await subscribe.xToken();
  const mxNFTAddress = await subscribe.mxNFT();
  
  console.log("✅ XToken 创建成功:", xTokenAddress);
  console.log("✅ MXNFT 创建成功:", mxNFTAddress);

  // 验证部署
  console.log("\n📊 验证部署...");
  
  const xTokenContract = loadContract("XToken");
  const xToken = new ethers.Contract(xTokenAddress, xTokenContract.abi, provider);
  
  const treasuryBalance = await xToken.balanceOf(config.treasury);
  const incentiveBalance = await xToken.balanceOf(config.incentivePool);
  const subscribeBalance = await xToken.balanceOf(subscribeAddress);
  
  console.log("   Treasury (国库池) 余额:", ethers.formatEther(treasuryBalance), "X (10%)");
  console.log("   IncentivePool (激励池) 余额:", ethers.formatEther(incentiveBalance), "X (10%)");
  console.log("   Subscribe 合约余额:", ethers.formatEther(subscribeBalance), "X (80%)");

  // 获取区块浏览器 URL
  const explorerUrl = network === "mainnet" 
    ? "https://etherscan.io" 
    : `https://${network}.etherscan.io`;

  // 输出结果
  console.log("\n" + "=".repeat(60));
  console.log("🎉 部署完成！");
  console.log("=".repeat(60));
  console.log("\n📜 合约地址:");
  console.log(`   Subscribe: ${subscribeAddress}`);
  console.log(`   XToken:    ${xTokenAddress}`);
  console.log(`   MXNFT:     ${mxNFTAddress}`);
  console.log("\n📋 多签钱包:");
  console.log(`   Treasury (国库池):      ${config.treasury}`);
  console.log(`   IncentivePool (激励池): ${config.incentivePool}`);
  console.log(`   SubscribePool (认购池): ${config.subscribePool}`);
  console.log(`   FundPool (基金池):      ${config.fundPool}`);
  console.log(`   TokenAdmin (代币管理):  ${config.tokenAdmin}`);
  console.log("\n🔗 区块浏览器:");
  console.log(`   ${explorerUrl}/address/${subscribeAddress}`);
  console.log("\n⚠️  请更新前端配置:");
  console.log("   frontend/js/web3.js → CONFIG.CONTRACTS");
  console.log("=".repeat(60) + "\n");

  return {
    subscribe: subscribeAddress,
    xToken: xTokenAddress,
    mxNFT: mxNFTAddress,
  };
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("\n❌ 部署失败:", error.message);
    process.exit(1);
  });

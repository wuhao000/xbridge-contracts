require("@nomicfoundation/hardhat-toolbox");
const fs = require("fs");
const YAML = require("yaml");

// 加载 YAML 配置文件
function loadConfig() {
  try {
    const configFile = fs.readFileSync("./config.yml", "utf8");
    return YAML.parse(configFile);
  } catch (error) {
    console.warn("Warning: config.yml not found or invalid, using defaults");
    return { networks: {}, etherscan: {}, deploy: {} };
  }
}

const config = loadConfig();

// 验证私钥是否有效（64位十六进制）
function isValidPrivateKey(key) {
  if (!key || typeof key !== 'string') return false;
  const cleanKey = key.startsWith('0x') ? key.slice(2) : key;
  return /^[0-9a-fA-F]{64}$/.test(cleanKey);
}

// 获取私钥：优先环境变量，其次配置文件
function getPrivateKey(network) {
  // 1. 先检查环境变量
  const envKey = process.env.PRIVATE_KEY;
  if (isValidPrivateKey(envKey)) {
    return [envKey];
  }
  
  // 2. 再检查配置文件
  const configKey = config.networks?.[network]?.private_key;
  if (isValidPrivateKey(configKey)) {
    return [configKey];
  }
  
  // 3. 都没有则返回空（需要交互式输入）
  return [];
}

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200
      }
    }
  },
  networks: {
    hardhat: {
      chainId: 31337
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337
    },
    sepolia: {
      url: config.networks?.sepolia?.rpc_url || "",
      accounts: getPrivateKey("sepolia"),
      chainId: 11155111
    },
    mainnet: {
      url: config.networks?.mainnet?.rpc_url || "",
      accounts: getPrivateKey("mainnet"),
      chainId: 1
    }
  },
  etherscan: {
    apiKey: config.etherscan?.api_key || ""
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts"
  }
};


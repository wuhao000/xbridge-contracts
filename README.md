# XBridge Contracts

Smart contracts for XBridge and MacroX.

## Contents

- `contracts/`: Solidity source code
- `scripts/`: deployment and utility scripts
- `test/`: Hardhat tests
- `docs/`: deployment and multisig notes
- `abi/`: admin ABIs

## Setup

```bash
npm install
```

## Common Commands

```bash
npm run compile
npm run test
npm run deploy:sepolia
npm run deploy:mainnet
```

## Notes

- Network settings are loaded from `config.yml`
- Do not commit real private keys or production secrets

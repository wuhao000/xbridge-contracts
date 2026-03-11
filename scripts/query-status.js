const hre = require("hardhat");
async function main() {
  const subscribe = await hre.ethers.getContractAt(
    "Subscribe",
    "0xb4aDCa35c2121c41C3eCD0F4Dca02e7aADe1da52"
  );
  const status = await subscribe.getSubscriptionStatus("0xA0e42f2aA4EACF46437B7145418Ca269ce4FAC90");
  console.log("subscriptionId:", status.subscriptionId.toString());
  console.log("amount:", hre.ethers.formatEther(status.amount));
  console.log("tokenAmount:", hre.ethers.formatEther(status.tokenAmount));
  console.log("timestamp:", status.timestamp.toString());
  console.log("unlockTime:", status.unlockTime.toString());
  console.log("canWithdraw:", status.canWithdraw);
  console.log("canClaim:", status.canClaim);
  console.log("executed:", status.executed);
  console.log("withdrawn:", status.withdrawn);
  console.log("referrer:", status.referrer);
  console.log("pendingBefore:", status.pendingBefore.toString());
  console.log("nftId:", status.nftId.toString());
}
main().catch(console.error);

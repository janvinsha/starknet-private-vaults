import { hash } from "starknet";
import { readFileSync, writeFileSync } from "node:fs";
const [src, out] = process.argv.slice(2);
for (const n of ["MockPrivacyPool", "MockShadowAccount", "MockShadowAnonymizer", "DemoNavVerifier", "NavReporter", "PrivateVault", "VaultFactory"]) {
  const sierra = JSON.parse(readFileSync(`${src}/private_vaults_${n}.contract_class.json`, "utf8"));
  const casm = JSON.parse(readFileSync(`${src}/private_vaults_${n}.compiled_contract_class.json`, "utf8"));
  const class_hash = hash.computeContractClassHash(sierra);
  const contract_class = { ...sierra, abi: JSON.stringify(sierra.abi) };
  writeFileSync(`${out}/${n}.json`, JSON.stringify({ name: n, class_hash, cch_blake: hash.computeCompiledClassHashBlake(casm), cch_poseidon: hash.computeCompiledClassHash(casm), contract_class }));
  console.log(n, class_hash);
}

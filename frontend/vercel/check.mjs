// node frontend/vercel/check.mjs: what the hosted /chain forwards and what it refuses.
import assert from "node:assert/strict";
import { target } from "./api/chain.js";

const at = (path, query = "") => `https://h.example/api/chain?__path=${path}${query}`;
const up = "https://cardano-preprod.blockfrost.io/api/v0/";
assert.equal(target("GET", at("blocks/latest")), `${up}blocks/latest`);
assert.equal(target("GET", at("addresses/addr_test1xyz/utxos", "&page=2")), `${up}addresses/addr_test1xyz/utxos?page=2`);
assert.equal(target("POST", at("tx/submit")), `${up}tx/submit`);
assert.equal(target("POST", at("utils/txs/evaluate/utxos")), `${up}utils/txs/evaluate/utxos`);
assert.equal(target("POST", at("ipfs/add")), null);
assert.equal(target("DELETE", at("blocks/latest")), null);
assert.equal(target("GET", at("../health")), null);
assert.equal(target("GET", at("blocks%3Flatest")), null);
console.log("ok   hosted /chain: forwards reads and the three writes, refuses the rest");

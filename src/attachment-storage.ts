import {
    FreenetWsApi,
    ContractKey,
    ContractContainer,
    ContractType,
    WasmContractV1,
    PutRequest,
    GetRequest
} from "@freenetorg/freenet-stdlib";

import {
    ContractCodeT
} from "@freenetorg/freenet-stdlib/common";

import {
    RelatedContractsT
} from "@freenetorg/freenet-stdlib/client-request";

import { blake3 } from "@noble/hashes/blake3.js";
import bs58 from "bs58";

import contractAsset from "./assets/attachment-contract.wasm";

import {
    Attachment,
    MAX_FILE_SIZE
} from "./attachments";

export const ATTACHMENT_CODE_HASH =
    "DDUkkSRRxGYd9BpUTXBpCJdRm9qA2Jp95Yk1CYNn5NXw";

export interface AttachmentReference {
    version: 1;
    contract_id: string;
    hash: string;
    mime: string;
    size: number;
}

function hex(bytes: Uint8Array): string {
    return Array.from(bytes)
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");
}

function contractBytes(): Uint8Array {
    const comma = contractAsset.indexOf(",");

    if (comma < 0 ||
        !contractAsset.slice(0, comma).includes(";base64")) {
        throw new Error("Invalid embedded WASM asset.");
    }

    return Uint8Array.from(
        atob(contractAsset.slice(comma + 1)),
        c => c.charCodeAt(0)
    );
}

function attachmentKey(hash: Uint8Array): ContractKey {
    const codeHash = bs58.decode(ATTACHMENT_CODE_HASH);

    const combined = new Uint8Array(64);

    combined.set(codeHash, 0);
    combined.set(hash, 32);

    return new ContractKey(
        blake3(combined),
        codeHash
    );
}

export async function retrieveAttachment(
    api: FreenetWsApi,
    reference: AttachmentReference
): Promise<Uint8Array> {

    if (reference.version !== 1 ||
        !/^[0-9a-f]{64}$/.test(reference.hash) ||
        !Number.isInteger(reference.size) ||
        reference.size < 1 ||
        reference.size > MAX_FILE_SIZE) {
        throw new Error("Invalid attachment reference.");
    }

    const hash = Uint8Array.from(
        reference.hash.match(/../g)!,
        value => parseInt(value, 16)
    );

    const key = attachmentKey(hash);

    if (key.encode() !== reference.contract_id) {
        throw new Error("Attachment contract ID mismatch.");
    }

    const response = await api.get(
        new GetRequest(key, false)
    );

    const bytes = Uint8Array.from(response.state);

    if (bytes.length !== reference.size) {
        throw new Error("Attachment size mismatch.");
    }

    if (hex(blake3(bytes)) !== reference.hash) {
        throw new Error("Attachment integrity check failed.");
    }

    return bytes;
}

export async function publishAttachment(
    api: FreenetWsApi,
    attachment: Attachment,
    progress: (message: string) => void = () => {}
): Promise<AttachmentReference> {

    const bytes = new Uint8Array(
        await attachment.file.arrayBuffer()
    );

    if (!bytes.length || bytes.length > MAX_FILE_SIZE) {
        throw new Error("Invalid attachment size.");
    }

    const hash = blake3(bytes);

    if (hex(hash) !== attachment.hash) {
        throw new Error("Selected attachment hash mismatch.");
    }

    const wasm = contractBytes();
    const codeHash = blake3(wasm);

    if (bs58.encode(codeHash) !== ATTACHMENT_CODE_HASH) {
        throw new Error("Attachment contract code hash mismatch.");
    }

    const key = attachmentKey(hash);

    const reference: AttachmentReference = {
        version: 1,
        contract_id: key.encode(),
        hash: hex(hash),
        mime: attachment.mime,
        size: bytes.length
    };

    const code = new ContractCodeT(
        Array.from(wasm),
        Array.from(codeHash)
    );

    const contract = new WasmContractV1(
        code,
        Array.from(hash),
        key
    );

    const container = new ContractContainer(
        ContractType.WasmContractV1,
        contract
    );

    const request = new PutRequest(
        container,
        Array.from(bytes),
        new RelatedContractsT([]),
        false,
        false
    );

    progress("Publishing attachment to Freenet...");

    const response = await api.put(request);

    if (response.key.encode() !== reference.contract_id) {
        throw new Error("Published contract ID mismatch.");
    }

    progress("Verifying stored attachment...");

    await retrieveAttachment(api, reference);

    progress("Attachment published and verified.");

    return reference;
}

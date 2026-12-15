import {
    getAttachment,
    clearAttachment,
    attachmentPending
} from "./attachments";

import { UpdateData, UpdateDataType, DeltaUpdate, UpdateRequest } from "@freenetorg/freenet-stdlib";
import { sendIdentityRequest } from "./identity";

import {
    FreenetWsApi,
    ContractKey,
    GetRequest
} from "@freenetorg/freenet-stdlib";

import type {
    ResponseHandler
} from "@freenetorg/freenet-stdlib";

import { blake3 } from "@noble/hashes/blake3.js";

const CONTRACT =
    "8D7oakz4XJ3xFu53CYojLv2ZS8CPVTsH8ULuDuFCtYic";

interface PostBody {
    thread_id: string;
    public_key: number[];
    nonce: string;
    name: string;
    subject: string;
    comment: string;
    timestamp: number;
}

interface Post {
    body: PostBody;
    signature: number[];
}

type Board = Record<string, Post>;

let board: Board = {};
let api: FreenetWsApi;

const status = document.getElementById("status")!;
const content = document.getElementById("board")!;
const stats = document.getElementById("stats")!;

function setStatus(message: string, good = true) {
    status.textContent = message;
    status.style.color = good ? "#b5bd68" : "#cc6666";
}

function posterId(body: PostBody): string {
    return Array.from(
        blake3(Uint8Array.from(body.public_key))
    )
        .map(b => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 8);
}

function sameIdentity(a: PostBody, b: PostBody): boolean {
    return a.public_key.length === b.public_key.length &&
        a.public_key.every((v, i) => v === b.public_key[i]);
}

function element(
    tag: string,
    className: string,
    value = ""
): HTMLElement {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = value;
    return el;
}

function renderPost(
    id: string,
    body: PostBody,
    root: PostBody,
    isRoot: boolean
): HTMLElement {

    const post = element(
        "article",
        isRoot ? "post original" : "post reply"
    );

    post.id = "post-" + id;

    const header = element("div", "post-header");

    if (body.subject) {
        header.append(
            element("span", "subject", body.subject)
        );
    }

    header.append(
        element("span", "name", body.name || "Anonymous")
    );

    const identity = posterId(body);
    const badge = element("span", "poster-id", "ID: " + identity);

    const hue = parseInt(identity.slice(0, 6), 16) % 360;
    badge.style.backgroundColor = `hsl(${hue}, 40%, 30%)`;

    header.append(badge);

    if (sameIdentity(body, root)) {
        header.append(element("span", "op", "(OP)"));
    }

    const date = new Date(body.timestamp * 1000);

    header.append(
        element(
            "span",
            "timestamp",
            date.toISOString()
                .replace("T", " ")
                .slice(0, 19) + " UTC"
        )
    );

    const reference = element(
        "button",
        "post-number",
        "No." + id.slice(0, 8)
    );

    reference.style.background = "transparent";
    reference.style.border = "0";
    reference.style.padding = "0";
    reference.title = "Reply to this post";

    reference.addEventListener("click", () => {
        openQuickReply(
            isRoot ? id : body.thread_id,
            id
        );
    });

    header.append(reference);
    header.append(renderBacklinks(id));

    post.append(header);

    const comment = element("div", "comment");

    for (const line of body.comment.split("\\n")) {
        comment.append(renderCommentLine(line));
    }

    post.append(comment);

    return post;
}

function renderBoard() {
    rebuildReferenceIndex();
    content.replaceChildren();

    const entries = Object.entries(board);

    const threads = entries
        .filter(([, post]) => !post.body.thread_id)
        .sort((a, b) =>
            b[1].body.timestamp - a[1].body.timestamp
        );

    stats.textContent =
        `${threads.length} threads | ${entries.length} posts`;

    for (const [id, root] of threads) {
        const thread = element("section", "thread");

        thread.append(
            renderPost(id, root.body, root.body, true)
        );

        const replies = entries
            .filter(([, post]) => post.body.thread_id === id)
            .sort((a, b) =>
                a[1].body.timestamp - b[1].body.timestamp
            );

        for (const [replyId, reply] of replies) {
            thread.append(
                renderPost(
                    replyId,
                    reply.body,
                    root.body,
                    false
                )
            );
        }

        content.append(thread);
    }

    if (!threads.length) {
        content.append(
            element("p", "empty", "No threads found.")
        );
    }
}

async function loadBoard() {
    setStatus("Retrieving board...");

    try {
        const key = ContractKey.fromInstanceId(CONTRACT);
        const request = new GetRequest(key, false);
        const response = await api.get(request);

        const json = new TextDecoder().decode(
            Uint8Array.from(response.state)
        );

        board = JSON.parse(json) as Board;

        renderBoard();
        setStatus("Connected to Freenet");
        void recognizeMyPosts();
    } catch (error) {
        console.error(error);
        setStatus("Board retrieval failed: " + String(error), false);
    }
}

const handler: ResponseHandler = {
    onContractPut: () => {},
    onContractGet: () => {},
    onContractUpdate: () => {},
    onContractUpdateNotification: () => {
        void loadBoard();
    },
    onContractNotFound: () => {
        setStatus("Board contract not found", false);
    },
    onDelegateResponse: response => {
        for (const value of response.values) {
            const message = value.inbound as unknown as {
                payload?: number[];
            };

            if (!message?.payload) continue;

            try {
                const result = JSON.parse(
                    new TextDecoder().decode(
                        Uint8Array.from(message.payload)
                    )
                );

                if (!handleRecognitionResponse(result)) {
                    handleIdentityResponse(result);
                }
            } catch (error) {
                console.error(error);
            }
        }
    },
    onErr: error => {
        cancelRecognition();
        console.error(error);
        setStatus("Freenet error: " + error.cause, false);
        if (signingPending) {
            finishPosting("Signing failed: " + error.cause, false);
        }
    },
    onOpen: () => {
        void loadBoard();
    },
    onClose: () => {
        cancelRecognition();
        setStatus("Disconnected from Freenet", false);
        if (signingPending) {
            finishPosting("Disconnected. Draft preserved.", false);
        }
    }
};

const protocol =
    location.protocol === "https:" ? "wss:" : "ws:";

const apiUrl = new URL(
    `${protocol}//${location.host}/v1/contract/command`
);

setStatus("Connecting to Freenet...");

api = new FreenetWsApi(apiUrl, handler, "");

document.getElementById("refresh")!
    .addEventListener("click", () => {
        void loadBoard();
    });



const qr = document.getElementById("quick-reply")!;
const qrHeader = document.getElementById("qr-header")!;
const qrTitle = document.getElementById("qr-title")!;
const qrName = document.getElementById("qr-name") as HTMLInputElement;
const qrSubject = document.getElementById("qr-subject") as HTMLInputElement;
const qrComment = document.getElementById("qr-comment") as HTMLTextAreaElement;
const qrSubmit = document.getElementById("qr-submit") as HTMLButtonElement;
const qrThread = document.getElementById("qr-thread")!;
const qrStatus = document.getElementById("qr-status")!;
const qrCount = document.getElementById("qr-count")!;
const initButton = document.getElementById("identity-init") as HTMLButtonElement;

let activeThread = "";
let signingPending = false;
let postingBusy = false;
let signingTimer: ReturnType<typeof setTimeout> | undefined;
let expectedBody: Record<string, unknown> | null = null;

interface SignedResult {
    ok: boolean;
    action: string;
    post_id: string;
    poster_id: string;
    post: Post;
}

function quickStatus(message: string, good = true) {
    qrStatus.textContent = message;
    qrStatus.style.color = good ? "#b5bd68" : "#cc6666";
}

function countComment() {
    const bytes = new TextEncoder().encode(qrComment.value).length;
    qrCount.textContent = `${bytes} / 8192 bytes`;
    qrCount.style.color = bytes > 8192 ? "#cc6666" : "";
}

function openQuickReply(threadId = "", quoteId = "") {
    if (postingBusy) return;

    if (activeThread !== threadId &&
        (qrComment.value.trim() ||
         getAttachment() ||
         attachmentPending())) {
        if (!confirm("Discard the current draft and change threads?")) {
            return;
        }

        qrComment.value = "";
        qrSubject.value = "";
        clearAttachment();
    }

    activeThread = threadId;

    qr.hidden = false;

    qrTitle.textContent = threadId ? "Quick Reply" : "New Thread";
    qrSubmit.textContent = threadId ? "Reply" : "Post";

    qrThread.textContent = threadId
        ? "Thread: " + threadId.slice(0, 8)
        : "New thread";

    if (quoteId) {
        const quote = ">>" + quoteId.slice(0, 8) + "\n";

        if (qrComment.value &&
            !qrComment.value.endsWith("\n")) {
            qrComment.value += "\n";
        }

        qrComment.value += quote;
    }

    quickStatus("");
    countComment();
    qrComment.focus();
}

function finishPosting(message: string, good = true) {
    clearTimeout(signingTimer);

    signingPending = false;
    postingBusy = false;
    expectedBody = null;

    qrSubmit.disabled = false;
    qrName.disabled = false;
    qrSubject.disabled = false;
    qrComment.disabled = false;
    initButton.disabled = false;

    quickStatus(message, good);
}

function handleIdentityResponse(result: any) {
    if (result.initialized === true) {
        setStatus("Identity initialized");
        void recognizeMyPosts();
        return;
    }

    if (result.action !== "signed_post" ||
        !signingPending ||
        !expectedBody) {
        return;
    }

    const body = result.post?.body;

    if (result.ok !== true ||
        !body ||
        !/^[0-9a-f]{64}$/.test(result.post_id) ||
        result.post.signature?.length !== 64 ||
        body.public_key?.length !== 32) {

        finishPosting("Invalid signing response.", false);
        return;
    }

    for (const field of [
        "thread_id",
        "name",
        "subject",
        "comment",
        "timestamp"
    ]) {
        if (body[field] !== expectedBody[field]) {
            finishPosting("Signing response mismatch.", false);
            return;
        }
    }

    clearTimeout(signingTimer);
    signingPending = false;

    void submitQuickPost(result as SignedResult);
}

async function submitQuickPost(result: SignedResult) {
    try {
        quickStatus("Submitting signed post...");

        const lookupKey = ContractKey.fromInstanceId(CONTRACT);

        const existing = await api.get(
            new GetRequest(lookupKey, true)
        );

        const code = existing.key.codePart();

        if (!code || code.length !== 32) {
            throw new Error("Contract code hash unavailable.");
        }

        const key = new ContractKey(
            lookupKey.bytes(),
            code
        );

        const delta = {
            [result.post_id]: result.post
        };

        const bytes = Array.from(
            new TextEncoder().encode(JSON.stringify(delta))
        );

        const update = new UpdateData(
            UpdateDataType.DeltaUpdate,
            new DeltaUpdate(bytes)
        );

        await api.update(new UpdateRequest(key, update));

        quickStatus("Verifying stored post...");

        await loadBoard();

        if (!board[result.post_id]) {
            throw new Error(
                "Update acknowledged, but post not found. Refresh before retrying."
            );
        }

        const myThread =
            result.post.body.thread_id || result.post_id;

        ownThreadKeys.set(
            myThread,
            result.post.body.public_key
        );

        renderBoard();

        qrComment.value = "";
        qrSubject.value = "";
        countComment();

        finishPosting("Posted successfully. ID: " + result.poster_id);

        qr.hidden = true;

        document.getElementById("post-" + result.post_id)
            ?.scrollIntoView({
                behavior: "smooth",
                block: "center"
            });

    } catch (error) {
        console.error(error);
        finishPosting(
            "Submission not confirmed: " + String(error),
            false
        );
    }
}

function signQuickPost() {
    if (postingBusy || recognitionRunning) return;

    if (attachmentPending()) {
        quickStatus("Please wait for file processing.", false);
        return;
    }

    if (getAttachment()) {
        quickStatus(
            "Attachment storage is not implemented yet. Remove the attachment to submit a text-only post.",
            false
        );
        return;
    }

    const name = qrName.value.trim() || "Anonymous";
    const subject = qrSubject.value;
    const comment = qrComment.value;

    if (!comment.trim()) {
        quickStatus("Please enter a comment.", false);
        return;
    }

    if (new TextEncoder().encode(comment).length > 8192) {
        quickStatus("Comment exceeds 8192 bytes.", false);
        return;
    }

    const root = activeThread ? board[activeThread] : null;

    if (activeThread && (!root || root.body.thread_id)) {
        quickStatus("Thread not found.", false);
        return;
    }

    expectedBody = {
        thread_id: activeThread,
        name,
        subject,
        comment,
        timestamp: Math.floor(Date.now() / 1000)
    };

    postingBusy = true;
    signingPending = true;

    qrSubmit.disabled = true;
    qrName.disabled = true;
    qrSubject.disabled = true;
    qrComment.disabled = true;
    initButton.disabled = true;

    quickStatus("Signing post...");

    signingTimer = setTimeout(() => {
        if (signingPending) {
            finishPosting(
                "Signing timed out. Draft preserved.",
                false
            );
        }
    }, 30000);

    try {
        sendIdentityRequest(api, "sign_post", {
            ...expectedBody,
            root_nonce: root ? root.body.nonce : ""
        });
    } catch (error) {
        finishPosting(String(error), false);
    }
}

document.getElementById("new-thread")!
    .addEventListener("click", () => openQuickReply());

document.getElementById("qr-close")!
    .addEventListener("click", () => {
        if (!postingBusy) qr.hidden = true;
    });

qrSubmit.addEventListener("click", signQuickPost);

qrComment.addEventListener("input", countComment);

initButton.addEventListener("click", () => {
    if (postingBusy) return;

    try {
        sendIdentityRequest(api, "initialize");
    } catch (error) {
        setStatus(String(error), false);
    }
});

// Draggable Quick Reply window

let drag: {
    x: number;
    y: number;
    left: number;
    top: number;
} | null = null;

qrHeader.addEventListener("pointerdown", event => {
    if (event.button !== 0 ||
        (event.target as HTMLElement).closest("button")) {
        return;
    }

    const rect = qr.getBoundingClientRect();

    drag = {
        x: event.clientX,
        y: event.clientY,
        left: rect.left,
        top: rect.top
    };

    qrHeader.setPointerCapture(event.pointerId);
});

qrHeader.addEventListener("pointermove", event => {
    if (!drag) return;

    const left = drag.left + event.clientX - drag.x;
    const top = drag.top + event.clientY - drag.y;

    qr.style.right = "auto";

    qr.style.left = Math.max(
        0,
        Math.min(window.innerWidth - qr.offsetWidth, left)
    ) + "px";

    qr.style.top = Math.max(
        0,
        Math.min(window.innerHeight - 35, top)
    ) + "px";
});

qrHeader.addEventListener("pointerup", () => {
    drag = null;
});

qrHeader.addEventListener("pointercancel", () => {
    drag = null;
});


// FreeChan v0.0.9 — references and personal recognition

const ownThreadKeys = new Map<string, number[]>();
const backlinkIndex = new Map<string, Set<string>>();
const referenceIndex = new Map<string, string | null>();

function resolveReference(ref: string): string | null {
    return referenceIndex.get(ref.toLowerCase()) ?? null;
}

function rebuildReferenceIndex() {
    referenceIndex.clear();
    backlinkIndex.clear();

    for (const id of Object.keys(board)) {
        referenceIndex.set(id, id);

        const short = id.slice(0, 8);

        if (referenceIndex.has(short)) {
            referenceIndex.set(short, null);
        } else {
            referenceIndex.set(short, id);
        }
    }

    for (const [sourceId, post] of Object.entries(board)) {
        const matches = post.body.comment.matchAll(
            />>([0-9a-f]{64}|[0-9a-f]{8})(?![0-9a-f])/gi
        );

        for (const match of matches) {
            const targetId = resolveReference(match[1]);

            if (!targetId || targetId === sourceId) {
                continue;
            }

            if (!backlinkIndex.has(targetId)) {
                backlinkIndex.set(targetId, new Set());
            }

            backlinkIndex.get(targetId)!.add(sourceId);
        }
    }
}

function isMyPost(id: string): boolean {
    const post = board[id];

    if (!post) return false;

    const threadId = post.body.thread_id || id;
    const myKey = ownThreadKeys.get(threadId);

    if (!myKey) return false;

    return myKey.length === post.body.public_key.length &&
        myKey.every(
            (value, index) =>
                value === post.body.public_key[index]
        );
}

function jumpToPost(id: string) {
    const target = document.getElementById("post-" + id);

    if (!target) return;

    target.scrollIntoView({
        behavior: "smooth",
        block: "center"
    });

    target.classList.add("post-highlight");

    setTimeout(() => {
        target.classList.remove("post-highlight");
    }, 2500);
}

function makeReference(
    id: string,
    label: string,
    className: string
): HTMLElement {

    const wrapper = element("span", "reference-wrapper");

    const link = document.createElement("a");

    link.href = "#post-" + id;
    link.className = className;
    link.textContent = label;
    link.title = "Jump to post " + id.slice(0, 8);

    link.addEventListener("click", event => {
        event.preventDefault();
        jumpToPost(id);
    });

    wrapper.append(link);

    if (isMyPost(id)) {
        wrapper.append(
            element("i", "you-indicator", "(You)")
        );
    }

    return wrapper;
}

function renderBacklinks(id: string): HTMLElement {
    const container = element("span", "backlinks");

    const replies = Array.from(
        backlinkIndex.get(id) || []
    );

    replies.sort((a, b) =>
        board[a].body.timestamp -
        board[b].body.timestamp ||
        a.localeCompare(b)
    );

    for (const replyId of replies) {
        container.append(
            makeReference(
                replyId,
                "No." + replyId.slice(0, 8),
                "backlink"
            )
        );
    }

    return container;
}

function renderCommentLine(line: string): HTMLElement {
    const container = element(
        "div",
        line.startsWith(">") ? "quote" : ""
    );

    const pattern =
        />>([0-9a-f]{64}|[0-9a-f]{8})(?![0-9a-f])/gi;

    let offset = 0;

    for (const match of line.matchAll(pattern)) {
        const index = match.index ?? 0;

        container.append(
            document.createTextNode(
                line.slice(offset, index)
            )
        );

        const target = resolveReference(match[1]);

        if (target) {
            container.append(
                makeReference(
                    target,
                    match[0],
                    "quote-reference"
                )
            );
        } else {
            container.append(
                document.createTextNode(match[0])
            );
        }

        offset = index + match[0].length;
    }

    container.append(
        document.createTextNode(
            line.slice(offset) || (line ? "" : "\u00a0")
        )
    );

    return container;
}

// Local identity recognition

let recognitionRunning = false;

let recognitionPending: {
    threadId: string;
    comment: string;
    timestamp: number;
    resolve: (key: number[] | null) => void;
} | null = null;

function cancelRecognition() {
    if (recognitionPending) {
        const pending = recognitionPending;
        recognitionPending = null;
        pending.resolve(null);
    }
}

function handleRecognitionResponse(result: any): boolean {
    if (!recognitionPending) return false;

    const pending = recognitionPending;
    const body = result.post?.body;

    if (result.action !== "signed_post" ||
        result.ok !== true ||
        !body ||
        body.thread_id !== pending.threadId ||
        body.comment !== pending.comment ||
        body.timestamp !== pending.timestamp ||
        body.public_key?.length !== 32) {
        return false;
    }

    recognitionPending = null;

    pending.resolve(body.public_key);

    return true;
}

function recognizeThread(
    threadId: string,
    rootNonce: string
): Promise<number[] | null> {

    return new Promise(resolve => {
        const timestamp = Math.floor(Date.now() / 1000);

        const comment =
            "FreeChan local identity recognition:" +
            threadId + ":" +
            Array.from(
                crypto.getRandomValues(new Uint8Array(16))
            ).map(b =>
                b.toString(16).padStart(2, "0")
            ).join("");

        const timer = setTimeout(() => {
            if (recognitionPending?.comment === comment) {
                recognitionPending = null;
            }

            resolve(null);
        }, 10000);

        recognitionPending = {
            threadId,
            comment,
            timestamp,
            resolve: key => {
                clearTimeout(timer);
                resolve(key);
            }
        };

        try {
            sendIdentityRequest(api, "sign_post", {
                thread_id: threadId,
                root_nonce: rootNonce,
                name: "Anonymous",
                subject: "",
                comment,
                timestamp
            });
        } catch (error) {
            console.error(error);
            cancelRecognition();
        }
    });
}

async function recognizeMyPosts() {
    if (recognitionRunning || postingBusy) return;

    const roots = Object.entries(board).filter(
        ([id, post]) =>
            !post.body.thread_id &&
            !ownThreadKeys.has(id) &&
            /^[0-9a-f]{64}$/.test(post.body.nonce)
    );

    if (!roots.length) return;

    recognitionRunning = true;

    qrSubmit.disabled = true;
    initButton.disabled = true;

    setStatus("Recognizing local identities...");

    try {
        for (const [id, root] of roots) {
            const key = await recognizeThread(
                id,
                root.body.nonce
            );

            if (!key) {
                setStatus(
                    "Identity recognition incomplete. Refresh to retry.",
                    false
                );
                return;
            }

            ownThreadKeys.set(id, key);
        }

        renderBoard();

        setStatus("Connected to Freenet");

    } catch (error) {
        console.error(error);

        setStatus(
            "Identity recognition failed.",
            false
        );

    } finally {
        recognitionRunning = false;

        qrSubmit.disabled = false;
        initButton.disabled = false;
    }
}

// Temporary v0.0.10c attachment storage test.

import {
    publishAttachment
} from "./attachment-storage";

const attachmentTestButton =
    document.createElement("button");

attachmentTestButton.type = "button";
attachmentTestButton.textContent = "Test Attachment Upload";
attachmentTestButton.style.marginTop = "5px";

document.getElementById("qr-file-status")!
    .after(attachmentTestButton);

let attachmentTestRunning = false;

attachmentTestButton.addEventListener("click", async () => {

    if (attachmentTestRunning ||
        postingBusy ||
        recognitionRunning ||
        attachmentPending()) {
        return;
    }

    const attachment = getAttachment();

    if (!attachment) {
        quickStatus("Select an attachment first.", false);
        return;
    }

    attachmentTestRunning = true;
    attachmentTestButton.disabled = true;
    qrSubmit.disabled = true;

    const start = performance.now();

    try {

        const reference = await publishAttachment(
            api,
            attachment,
            message => quickStatus(message)
        );

        const elapsed = Math.round(
            performance.now() - start
        );

        console.log(
            "FREECHAN ATTACHMENT STORAGE TEST",
            reference
        );

        quickStatus(
            "PASS: " +
            reference.size +
            " bytes verified in " +
            elapsed +
            " ms. Contract: " +
            reference.contract_id
        );

    } catch (error) {

        console.error(error);

        quickStatus(
            "Attachment upload failed: " +
            String(error),
            false
        );

    } finally {

        attachmentTestRunning = false;
        attachmentTestButton.disabled = false;
        qrSubmit.disabled = recognitionRunning || postingBusy;

    }
});

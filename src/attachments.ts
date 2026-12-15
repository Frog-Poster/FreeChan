import { blake3 } from "@noble/hashes/blake3.js";

export const MAX_FILE_SIZE = 10 * 1024 * 1024;

export interface Attachment {
    file: File;
    mime: string;
    hash: string;
    url: string;
}

const picker = document.getElementById(
    "qr-file"
) as HTMLInputElement;

const drop = document.getElementById("qr-drop")!;
const panel = document.getElementById("qr-attachment")!;
const preview = document.getElementById("qr-preview")!;
const info = document.getElementById("qr-file-info")!;
const status = document.getElementById("qr-file-status")!;
const quickReply = document.getElementById("quick-reply")!;

let selected: Attachment | null = null;
let generation = 0;
let processing = false;

export function getAttachment(): Attachment | null {
    return selected;
}

export function attachmentPending(): boolean {
    return processing;
}

function setFileStatus(message: string, good = true) {
    status.textContent = message;
    status.style.color = good ? "#b5bd68" : "#cc6666";
}

function releaseAttachment() {
    preview.replaceChildren();

    if (selected) {
        URL.revokeObjectURL(selected.url);
    }

    selected = null;
    panel.hidden = true;
    info.textContent = "";
    picker.value = "";
}

export function clearAttachment() {
    generation++;
    processing = false;
    releaseAttachment();
    setFileStatus("");
}

function formatSize(bytes: number): string {
    if (bytes < 1024) {
        return bytes + " bytes";
    }

    if (bytes < 1024 * 1024) {
        return (bytes / 1024).toFixed(1) + " KiB";
    }

    return (bytes / (1024 * 1024)).toFixed(2) + " MiB";
}

function detectMime(bytes: Uint8Array): string | null {
    const starts = (signature: number[]) =>
        signature.every((value, index) =>
            bytes[index] === value
        );

    // GIF87a and GIF89a (static and animated)
    if (starts([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
        starts([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) {
        return "image/gif";
    }

    // PDF document header
    if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) {
        return "application/pdf";
    }

    // JPEG
    if (starts([0xff, 0xd8, 0xff])) {
        return "image/jpeg";
    }

    // PNG
    if (starts([
        0x89, 0x50, 0x4e, 0x47,
        0x0d, 0x0a, 0x1a, 0x0a
    ])) {
        return "image/png";
    }

    // EBML header: preliminary WebM identification
    if (starts([0x1a, 0x45, 0xdf, 0xa3])) {
        return "video/webm";
    }

    // MP4 file type box
    if (bytes.length >= 12 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70) {
        return "video/mp4";
    }

    // MP3 ID3 header
    if (starts([0x49, 0x44, 0x33])) {
        return "audio/mpeg";
    }

    // Possible MPEG audio frame header
    if (bytes.length >= 4 &&
        bytes[0] === 0xff &&
        (bytes[1] & 0xe0) === 0xe0 &&
        (bytes[1] & 0x06) === 0x02) {
        return "audio/mpeg";
    }

    return null;
}

function expectedMime(filename: string): string | null {
    const extension = filename.toLowerCase().split(".").pop();

    switch (extension) {
        case "jpg":
        case "jpeg":
            return "image/jpeg";
        case "png":
            return "image/png";
        case "gif":
            return "image/gif";
        case "pdf":
            return "application/pdf";
        case "webm":
            return "video/webm";
        case "mp4":
            return "video/mp4";
        case "mp3":
            return "audio/mpeg";
        default:
            return null;
    }
}

async function selectAttachment(file: File) {
    const ticket = ++generation;

    processing = false;
    releaseAttachment();
    setFileStatus("");

    if (file.size === 0) {
        setFileStatus("Empty files are not allowed.", false);
        return;
    }

    if (file.size > MAX_FILE_SIZE) {
        setFileStatus(
            "File exceeds the 10 MiB limit.",
            false
        );
        return;
    }

    const expected = expectedMime(file.name);

    if (!expected) {
        setFileStatus(
            "Unsupported file extension.",
            false
        );
        return;
    }

    processing = true;
    setFileStatus("Checking attachment...");

    try {
        const bytes = new Uint8Array(
            await file.arrayBuffer()
        );

        if (ticket !== generation) return;

        const mime = detectMime(bytes);

        if (!mime || mime !== expected) {
            setFileStatus(
                "File contents do not match the extension.",
                false
            );
            return;
        }

        const hash = Array.from(blake3(bytes))
            .map(b => b.toString(16).padStart(2, "0"))
            .join("");

        const blob = new Blob([bytes], { type: mime });
        const url = URL.createObjectURL(blob);

        selected = {
            file,
            mime,
            hash,
            url
        };

        info.textContent =
            file.name + " (" + formatSize(file.size) + ")";

        info.title = "BLAKE3: " + hash;

        if (mime === "application/pdf") {
            const documentBox = document.createElement("div");
            documentBox.className = "pdf-preview";

            const icon = document.createElement("div");
            icon.className = "pdf-icon";
            icon.textContent = "PDF";

            const label = document.createElement("div");
            label.textContent = "PDF Document";

            const link = document.createElement("a");
            link.href = url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = "Open PDF";

            const download = document.createElement("a");
            download.href = url;
            download.download = file.name;
            download.textContent = "Download PDF";

            documentBox.append(icon, label, link, download);
            preview.append(documentBox);

            panel.hidden = false;

            setFileStatus(
                "PDF selected — local preview only."
            );

            return;
        }

        let media: HTMLImageElement |
                   HTMLVideoElement |
                   HTMLAudioElement;

        if (mime.startsWith("image/")) {
            const image = document.createElement("img");

            image.alt = "Attachment preview";

            image.addEventListener("load", () => {
                if (ticket !== generation) return;

                info.textContent =
                    file.name +
                    " (" + formatSize(file.size) +
                    ", " + image.naturalWidth +
                    "x" + image.naturalHeight + ")";
            });

            media = image;

        } else if (mime.startsWith("video/")) {
            const video = document.createElement("video");

            video.controls = true;
            video.autoplay = false;
            video.preload = "metadata";
            video.playsInline = true;

            media = video;

        } else {
            const audio = document.createElement("audio");

            audio.controls = true;
            audio.autoplay = false;
            audio.preload = "metadata";

            media = audio;
        }

        media.addEventListener("error", () => {
            if (ticket !== generation) return;

            clearAttachment();

            setFileStatus(
                "Unable to decode or preview this file.",
                false
            );
        });

        media.src = url;

        preview.append(media);
        panel.hidden = false;

        setFileStatus(
            "Attachment selected — local preview only."
        );

    } catch (error) {
        if (ticket !== generation) return;

        console.error(error);
        releaseAttachment();

        setFileStatus(
            "Attachment processing failed.",
            false
        );

    } finally {
        if (ticket === generation) {
            processing = false;
        }
    }
}

function acceptFiles(files: File[]) {
    if (files.length !== 1) {
        setFileStatus(
            "Only one attachment per post is allowed.",
            false
        );
        return;
    }

    void selectAttachment(files[0]);
}

drop.addEventListener("click", () => {
    picker.click();
});

drop.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        picker.click();
    }
});

picker.addEventListener("change", () => {
    if (picker.files?.length) {
        acceptFiles(Array.from(picker.files));
    }
});

drop.addEventListener("dragover", event => {
    event.preventDefault();
    drop.classList.add("drag-active");
});

drop.addEventListener("dragleave", () => {
    drop.classList.remove("drag-active");
});

drop.addEventListener("drop", event => {
    event.preventDefault();
    drop.classList.remove("drag-active");

    if (event.dataTransfer?.files.length) {
        acceptFiles(Array.from(event.dataTransfer.files));
    }
});

quickReply.addEventListener("paste", event => {
    const files = Array.from(
        event.clipboardData?.files || []
    );

    if (!files.length) return;

    event.preventDefault();

    if (files.length !== 1) {
        setFileStatus(
            "Only one attachment per post is allowed.",
            false
        );
        return;
    }

    const file = files[0];

    if (file.type === "image/png" ||
        file.type === "image/jpeg" ||
        file.type === "image/gif") {

        const extension =
            file.type === "image/png" ? "png" :
            file.type === "image/gif" ? "gif" : "jpg";

        const renamed = new File(
            [file],
            "clipboard-" + Date.now() + "." + extension,
            { type: file.type }
        );

        void selectAttachment(renamed);

    } else {
        acceptFiles(files);
    }
});

document.getElementById("qr-remove-file")!
    .addEventListener("click", clearAttachment);

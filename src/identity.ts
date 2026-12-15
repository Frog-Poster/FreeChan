import {
    FreenetWsApi,
    DelegateRequest,
    InboundDelegateMsg
} from "@freenetorg/freenet-stdlib";

import {
    ClientRequestT,
    ClientRequestType,
    DelegateKeyT,
    ApplicationMessagesT,
    DelegateRequestType,
    InboundDelegateMsgType
} from "@freenetorg/freenet-stdlib/client-request";

import {
    ApplicationMessageT
} from "@freenetorg/freenet-stdlib/common";

import bs58 from "bs58";

export const IDENTITY_DELEGATE =
    "GLdVsRMsidyxHK78Vm3U2q6CvCNasRwVFMj1hAvVbC5T";

export const IDENTITY_CODE_HASH =
    "7FACP2wfJNGn9aRaq4obpBCVf5o7hCvH3ozBmTVLDRgY";

export function sendIdentityRequest(
    api: FreenetWsApi,
    action: "ping" | "status" | "initialize" | "sign_post",
    data: Record<string, unknown> = {}
): void {

    const key = new DelegateKeyT(
        Array.from(bs58.decode(IDENTITY_DELEGATE)),
        Array.from(bs58.decode(IDENTITY_CODE_HASH))
    );

    const payload = Array.from(
        new TextEncoder().encode(
            JSON.stringify({ ...data, action })
        )
    );

    const message = new ApplicationMessageT(
        payload,
        [],
        false
    );

    const inbound = new InboundDelegateMsg(
        InboundDelegateMsgType.common_ApplicationMessage,
        message
    );

    const messages = new ApplicationMessagesT(
        key,
        [],
        [inbound]
    );

    const delegateRequest = new DelegateRequest(
        DelegateRequestType.ApplicationMessages,
        messages
    );

    const request = new ClientRequestT(
        ClientRequestType.DelegateRequest,
        delegateRequest
    );

    const transport = api as unknown as {
        sendRequest(request: ClientRequestT): void;
    };

    transport.sendRequest(request);
}

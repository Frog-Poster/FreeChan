use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use ed25519_dalek::{Signer, SigningKey};

const MASTER_KEY: &[u8] = b"freechan/master/v1";

const WEBSITE: &str =
    "5QumenG7TUPoBwmrWQuJ81r27mznMCcWj3SxskQYMTEn";

struct FreeChanIdentity;

#[derive(Deserialize)]
struct SignRequest {
    thread_id: String,
    root_nonce: String,
    name: String,
    subject: String,
    comment: String,
    timestamp: u64,
}

#[derive(Serialize)]
struct PostBody {
    thread_id: String,
    public_key: [u8; 32],
    nonce: String,
    name: String,
    subject: String,
    comment: String,
    timestamp: u64,
}

#[derive(Serialize)]
struct Post {
    body: PostBody,
    signature: Vec<u8>,
}

fn error(message: &str) -> DelegateError {
    DelegateError::Other(message.to_string())
}

fn respond(value: Value)
    -> Result<Vec<OutboundDelegateMsg>, DelegateError>
{
    let payload = serde_json::to_vec(&value)
        .map_err(|e| DelegateError::Deser(e.to_string()))?;

    Ok(vec![
        OutboundDelegateMsg::ApplicationMessage(
            ApplicationMessage::new(payload).processed(true)
        )
    ])
}

fn random32() -> Result<[u8; 32], DelegateError> {
    let bytes = freenet_stdlib::rand::rand_bytes(32);

    let key: [u8; 32] = bytes.try_into()
        .map_err(|_| error("Invalid random byte count"))?;

    if key.iter().all(|&b| b == 0) {
        return Err(error("Random generation failed"));
    }

    Ok(key)
}

fn valid_hash(value: &str) -> bool {
    value.len() == 64
        && value.bytes().all(|b|
            b.is_ascii_digit() ||
            (b'a'..=b'f').contains(&b)
        )
}

fn sign_post(
    ctx: &mut DelegateCtx,
    request: Value,
) -> Result<Vec<OutboundDelegateMsg>, DelegateError> {

    let req: SignRequest = serde_json::from_value(request)
        .map_err(|e| DelegateError::Deser(e.to_string()))?;

    if req.name.chars().count() > 64
        || req.subject.chars().count() > 128
        || req.comment.trim().is_empty()
        || req.comment.len() > 8192
    {
        return Err(error("Invalid post content"));
    }

    if !req.thread_id.is_empty()
        && (!valid_hash(&req.thread_id)
            || !valid_hash(&req.root_nonce))
    {
        return Err(error("Invalid thread reference"));
    }

    let master: [u8; 32] = ctx.get_secret(MASTER_KEY)
        .ok_or_else(|| error("Identity not initialized"))?
        .try_into()
        .map_err(|_| error("Invalid master key"))?;

    let nonce = blake3::hash(&random32()?)
        .to_hex()
        .to_string();

    let context = if req.thread_id.is_empty() {
        nonce.clone()
    } else {
        req.root_nonce
    };

    let derived = blake3::keyed_hash(
        &master,
        format!("FreeChan/Thread/v1:{}", context).as_bytes()
    );

    let key = SigningKey::from_bytes(derived.as_bytes());

    let body = PostBody {
        thread_id: req.thread_id,
        public_key: key.verifying_key().to_bytes(),
        nonce,
        name: if req.name.trim().is_empty() {
            "Anonymous".to_string()
        } else {
            req.name
        },
        subject: req.subject,
        comment: req.comment,
        timestamp: req.timestamp,
    };

    let mut message = b"FreeChan/Post/v1:".to_vec();

    message.extend(
        serde_json::to_vec(&body)
            .map_err(|e| DelegateError::Deser(e.to_string()))?
    );

    let id = blake3::hash(&message)
        .to_hex()
        .to_string();

    let poster_id = blake3::hash(&body.public_key)
        .to_hex()
        .to_string();

    let signature = key.sign(&message);

    let post = Post {
        body,
        signature: signature.to_bytes().to_vec(),
    };

    respond(json!({
        "ok": true,
        "action": "signed_post",
        "post_id": id,
        "poster_id": &poster_id[..8],
        "post": post
    }))
}

#[delegate]
impl DelegateInterface for FreeChanIdentity {
    fn process(
        ctx: &mut DelegateCtx,
        _params: Parameters<'static>,
        origin: Option<MessageOrigin>,
        message: InboundDelegateMsg,
    ) -> Result<Vec<OutboundDelegateMsg>, DelegateError> {

        match origin {
            Some(MessageOrigin::WebApp(id))
                if id.to_string() == WEBSITE => {}
            _ => return Err(error("Unauthorized application")),
        }

        let msg = match message {
            InboundDelegateMsg::ApplicationMessage(msg) => msg,
            _ => return Err(error("Unsupported message")),
        };

        if msg.payload.len() > 65536 {
            return Err(error("Request too large"));
        }

        let request: Value =
            serde_json::from_slice(&msg.payload)
                .map_err(|e| DelegateError::Deser(e.to_string()))?;

        match request.get("action").and_then(Value::as_str) {

            Some("ping") => respond(json!({
                "ok": true,
                "delegate": "FreeChan Identity",
                "version": "0.0.2"
            })),

            Some("status") => respond(json!({
                "ok": true,
                "initialized": ctx.has_secret(MASTER_KEY)
            })),

            Some("initialize") => {
                if ctx.has_secret(MASTER_KEY) {
                    return respond(json!({
                        "ok": true,
                        "initialized": true,
                        "created": false
                    }));
                }

                let key = random32()?;

                if !ctx.set_secret(MASTER_KEY, &key) {
                    return Err(error(
                        "Encrypted secret storage failed"
                    ));
                }

                respond(json!({
                    "ok": true,
                    "initialized": true,
                    "created": true
                }))
            }

            Some("sign_post") => sign_post(ctx, request),

            _ => Err(error("Unknown action")),
        }
    }
}

use ed25519_dalek::{Signer, SigningKey};
use serde::Serialize;
use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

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

fn random_bytes() -> [u8; 32] {
    let mut bytes = [0u8; 32];
    fs::File::open("/dev/urandom")
        .unwrap()
        .read_exact(&mut bytes)
        .unwrap();
    bytes
}

fn master_key(user: &str) -> [u8; 32] {
    assert!(
        !user.is_empty() && user.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'),
        "Invalid identity name"
    );

    let path = format!("identities/{}.key", user);

    if Path::new(&path).exists() {
        return fs::read(&path)
            .unwrap()
            .try_into()
            .expect("Invalid identity key");
    }

    let secret = random_bytes();

    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .unwrap()
        .write_all(&secret)
        .unwrap();

    secret
}

fn main() {
    let args: Vec<String> = env::args().collect();

    if args.len() != 5 {
        println!("Usage:");
        println!("freechan-post new USER SUBJECT COMMENT");
        println!("freechan-post reply USER THREAD_ID COMMENT");
        return;
    }

    let mode = &args[1];
    let user = &args[2];
    let comment = &args[4];

    let nonce = blake3::hash(&random_bytes()).to_hex().to_string();

    let (thread_id, subject, context) = match mode.as_str() {
        "new" => (String::new(), args[3].clone(), nonce.clone()),
        "reply" => {
            let id = &args[3];

            let state: serde_json::Value =
                serde_json::from_slice(&fs::read("board-state.json").unwrap()).unwrap();

            let root = &state[id]["body"];

            assert!(root["thread_id"].as_str() == Some(""), "Thread not found");

            (
                id.clone(),
                String::new(),
                root["nonce"].as_str().unwrap().to_string(),
            )
        }
        _ => panic!("Use new or reply"),
    };

    let master = master_key(user);

    let derived = blake3::keyed_hash(
        &master,
        format!("FreeChan/Thread/v1:{}", context).as_bytes(),
    );

    let key = SigningKey::from_bytes(derived.as_bytes());

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();

    let body = PostBody {
        thread_id,
        public_key: key.verifying_key().to_bytes(),
        nonce,
        name: "Anonymous".to_string(),
        subject,
        comment: comment.clone(),
        timestamp,
    };

    let mut message = b"FreeChan/Post/v1:".to_vec();
    message.extend(serde_json::to_vec(&body).unwrap());

    let id = blake3::hash(&message).to_hex().to_string();

    let poster_id = blake3::hash(&body.public_key).to_hex().to_string();

    let signature = key.sign(&message);

    let post = Post {
        body,
        signature: signature.to_bytes().to_vec(),
    };

    let mut board = BTreeMap::new();
    board.insert(id.clone(), post);

    fs::write("pending-post.json", serde_json::to_vec(&board).unwrap()).unwrap();

    println!("Signed post created");
    println!("Post ID: {}", id);
    println!("Poster ID: {}", &poster_id[..8]);
    println!("Output: pending-post.json");
}

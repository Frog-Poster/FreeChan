use ed25519_dalek::{Signature, VerifyingKey};
use freenet_stdlib::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PostBody {
    thread_id: String,
    public_key: [u8; 32],
    nonce: String,
    name: String,
    subject: String,
    comment: String,
    timestamp: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Post {
    body: PostBody,
    signature: Vec<u8>,
}

type Board = BTreeMap<String, Post>;

fn encode<T: Serialize>(value: &T) -> Result<Vec<u8>, ContractError> {
    serde_json::to_vec(value).map_err(|e| ContractError::Deser(e.to_string()))
}

fn decode<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T, ContractError> {
    serde_json::from_slice(bytes).map_err(|e| ContractError::Deser(e.to_string()))
}

fn valid_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn signing_bytes(body: &PostBody) -> Result<Vec<u8>, ContractError> {
    let mut bytes = b"FreeChan/Post/v1:".to_vec();
    bytes.extend(encode(body)?);
    Ok(bytes)
}

fn post_id(post: &Post) -> Result<String, ContractError> {
    Ok(blake3::hash(&signing_bytes(&post.body)?)
        .to_hex()
        .to_string())
}

fn validate_post(id: &str, post: &Post) -> Result<(), ContractError> {
    let body = &post.body;

    if body.name.chars().count() > 64
        || body.subject.chars().count() > 128
        || body.comment.trim().is_empty()
        || body.comment.len() > 8192
        || body.nonce.is_empty()
        || body.nonce.len() > 128
        || (!body.thread_id.is_empty() && !valid_hash(&body.thread_id))
        || post_id(post)? != id
    {
        return Err(ContractError::InvalidUpdate);
    }

    let key =
        VerifyingKey::from_bytes(&body.public_key).map_err(|_| ContractError::InvalidUpdate)?;

    let signature =
        Signature::from_slice(&post.signature).map_err(|_| ContractError::InvalidUpdate)?;

    key.verify_strict(&signing_bytes(body)?, &signature)
        .map_err(|_| ContractError::InvalidUpdate)?;

    Ok(())
}

fn read_board(bytes: &[u8]) -> Result<Board, ContractError> {
    let board: Board = decode(bytes)?;

    for (id, post) in &board {
        validate_post(id, post)?;
    }

    Ok(board)
}

fn merge(board: &mut Board, bytes: &[u8]) -> Result<(), ContractError> {
    if bytes.is_empty() {
        return Ok(());
    }

    let incoming = read_board(bytes)?;

    for (id, post) in incoming {
        if let Some(existing) = board.get(&id) {
            // Deterministic resolution of equivalent
            // posts with different valid signatures.
            if post.signature < existing.signature {
                board.insert(id, post);
            }
        } else {
            board.insert(id, post);
        }
    }

    Ok(())
}

struct FreeChan;

#[contract]
impl ContractInterface for FreeChan {
    fn validate_state(
        _parameters: Parameters<'static>,
        state: State<'static>,
        _related: RelatedContracts<'static>,
    ) -> Result<ValidateResult, ContractError> {
        read_board(state.as_ref())?;
        Ok(ValidateResult::Valid)
    }

    fn update_state(
        _parameters: Parameters<'static>,
        state: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> Result<UpdateModification<'static>, ContractError> {
        let mut board = read_board(state.as_ref())?;

        for update in data {
            match update {
                UpdateData::State(s) => {
                    merge(&mut board, s.as_ref())?;
                }
                UpdateData::Delta(d) => {
                    merge(&mut board, d.as_ref())?;
                }
                UpdateData::StateAndDelta { state, delta } => {
                    merge(&mut board, state.as_ref())?;
                    merge(&mut board, delta.as_ref())?;
                }
                _ => {
                    return Err(ContractError::InvalidUpdate);
                }
            }
        }

        Ok(UpdateModification::valid(State::from(encode(&board)?)))
    }

    fn summarize_state(
        _parameters: Parameters<'static>,
        state: State<'static>,
    ) -> Result<StateSummary<'static>, ContractError> {
        let board = read_board(state.as_ref())?;

        let summary: BTreeSet<String> = board
            .values()
            .map(|post| encode(post).map(|bytes| blake3::hash(&bytes).to_hex().to_string()))
            .collect::<Result<_, _>>()?;

        Ok(StateSummary::from(encode(&summary)?))
    }

    fn get_state_delta(
        _parameters: Parameters<'static>,
        state: State<'static>,
        summary: StateSummary<'static>,
    ) -> Result<StateDelta<'static>, ContractError> {
        let board = read_board(state.as_ref())?;

        let known: BTreeSet<String> = if summary.as_ref().is_empty() {
            BTreeSet::new()
        } else {
            decode(summary.as_ref())?
        };

        let mut missing = Board::new();

        for (id, post) in board {
            let fingerprint = blake3::hash(&encode(&post)?).to_hex().to_string();

            if !known.contains(&fingerprint) {
                missing.insert(id, post);
            }
        }

        if missing.is_empty() {
            return Ok(StateDelta::from(vec![]));
        }

        Ok(StateDelta::from(encode(&missing)?))
    }
}

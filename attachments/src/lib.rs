use freenet_stdlib::prelude::*;

const MAX_SIZE: usize = 10 * 1024 * 1024;

struct FreeChanAttachment;

fn validate_blob(parameters: &[u8], bytes: &[u8]) -> Result<(), ContractError> {
    if parameters.len() != 32 {
        return Err(ContractError::InvalidUpdate);
    }

    if bytes.is_empty() || bytes.len() > MAX_SIZE {
        return Err(ContractError::InvalidUpdate);
    }

    let hash = blake3::hash(bytes);

    if hash.as_bytes().as_slice() != parameters {
        return Err(ContractError::InvalidUpdate);
    }

    Ok(())
}

#[contract]
impl ContractInterface for FreeChanAttachment {
    fn validate_state(
        parameters: Parameters<'static>,
        state: State<'static>,
        _related: RelatedContracts<'static>,
    ) -> Result<ValidateResult, ContractError> {
        validate_blob(parameters.as_ref(), state.as_ref())?;

        Ok(ValidateResult::Valid)
    }

    fn update_state(
        parameters: Parameters<'static>,
        state: State<'static>,
        data: Vec<UpdateData<'static>>,
    ) -> Result<UpdateModification<'static>, ContractError> {
        validate_blob(parameters.as_ref(), state.as_ref())?;

        // Attachments are immutable.
        // Accept only identical copies.

        for update in data {
            match update {
                UpdateData::State(incoming) => {
                    if incoming.as_ref() != state.as_ref() {
                        return Err(ContractError::InvalidUpdate);
                    }
                }

                UpdateData::Delta(incoming) => {
                    if !incoming.as_ref().is_empty() && incoming.as_ref() != state.as_ref() {
                        return Err(ContractError::InvalidUpdate);
                    }
                }

                _ => {
                    return Err(ContractError::InvalidUpdate);
                }
            }
        }

        Ok(UpdateModification::valid(state))
    }

    fn summarize_state(
        parameters: Parameters<'static>,
        state: State<'static>,
    ) -> Result<StateSummary<'static>, ContractError> {
        validate_blob(parameters.as_ref(), state.as_ref())?;

        Ok(StateSummary::from(
            blake3::hash(state.as_ref()).as_bytes().to_vec(),
        ))
    }

    fn get_state_delta(
        parameters: Parameters<'static>,
        state: State<'static>,
        summary: StateSummary<'static>,
    ) -> Result<StateDelta<'static>, ContractError> {
        validate_blob(parameters.as_ref(), state.as_ref())?;

        let hash = blake3::hash(state.as_ref());

        if summary.as_ref() == hash.as_bytes() {
            return Ok(StateDelta::from(vec![]));
        }

        Ok(StateDelta::from(state.as_ref().to_vec()))
    }
}

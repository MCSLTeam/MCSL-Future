//! mcsl-client: IAM/RBAC, encrypted credential vault, node registry, optional TLS helper,
//! transparent WebSocket relay (/proxy/{daemon_id}/api/v2 with TOFU pinning), and embedded WebUI.

pub mod auth;
pub mod mirrors;
pub mod registry;
pub mod server;
pub mod tls;
pub mod tofu;
pub mod vault;

pub use mcsl_protocol::PROTOCOL_VERSION;

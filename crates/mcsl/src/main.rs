use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use clap::Parser;
use mcsl_client::auth::ClientAuth;
use mcsl_client::registry::{DaemonNode, NodeRegistry};
use mcsl_client::server::{ClientState, build_router as build_client_router};
use mcsl_client::tls::{TlsListener, load_tls_acceptor};
use mcsl_client::vault::CredentialVault;
use mcsl_core::repository::DaemonStore;
use mcsl_core::sql_store::SqliteStore;
use mcsl_daemon::dispatcher::{DaemonState, spawn_background_tasks};
use mcsl_daemon::server::build_router as build_daemon_router;
use tokio::net::TcpListener;
use tokio_rustls::TlsAcceptor;
use uuid::Uuid;

#[derive(Debug, Parser)]
#[command(
    name = "mcsl",
    version,
    about = "MCSL Future unified single-binary entrypoint"
)]
struct Cli {
    /// Run only the mcsl-daemon node runtime
    #[arg(long, conflicts_with = "client_only")]
    daemon_only: bool,

    /// Run only the mcsl-client relay and WebUI host
    #[arg(long, conflicts_with = "daemon_only")]
    client_only: bool,

    /// Bind address for mcsl-daemon (/api/v2)
    #[arg(long, default_value = "127.0.0.1:11452")]
    daemon_addr: SocketAddr,

    /// Bind address for mcsl-client (WebUI & /proxy/{daemon_id}/api/v2)
    #[arg(long, default_value = "127.0.0.1:11451")]
    client_addr: SocketAddr,

    /// Root data directory for SQLite database, node registry, vault, users, and ScopedFs
    #[arg(long, default_value = "./data")]
    data_dir: PathBuf,

    /// Optional SQLite or PostgreSQL database URL (overrides SQLite in --data-dir; PostgreSQL requires --features postgres)
    #[arg(long)]
    database_url: Option<String>,

    /// Disable authentication on /api/v2 and /api/client/* (local debugging only)
    #[arg(long)]
    no_auth: bool,

    /// Optional PEM certificate chain for built-in TLS (HTTPS/WSS) on mcsl-client (and daemon if unset)
    #[arg(long, requires = "tls_key")]
    tls_cert: Option<PathBuf>,

    /// Optional PEM private key for built-in TLS on mcsl-client (and daemon if unset)
    #[arg(long, requires = "tls_cert")]
    tls_key: Option<PathBuf>,

    /// Optional separate PEM certificate chain for mcsl-daemon (/api/v2 WSS)
    #[arg(long, requires = "daemon_tls_key")]
    daemon_tls_cert: Option<PathBuf>,

    /// Optional separate PEM private key for mcsl-daemon (/api/v2 WSS)
    #[arg(long, requires = "daemon_tls_cert")]
    daemon_tls_key: Option<PathBuf>,
}

fn load_or_create_root_token(store: &dyn DaemonStore, data_dir: &Path) -> anyhow::Result<String> {
    let token = if let Some(existing) = store.get_kv("root_token") {
        existing
    } else {
        let generated = format!(
            "mcsl_{}{}",
            Uuid::new_v4().simple(),
            Uuid::new_v4().simple()
        );
        store
            .set_kv("root_token", &generated)
            .map_err(|e| anyhow::anyhow!("failed to persist root token: {e}"))?;
        let token_path = data_dir.join("admin.token");
        write_secret_file(&token_path, &generated)?;
        tracing::info!(token_file = %token_path.display(), "generated initial admin token");
        generated
    };
    let token_path = data_dir.join("admin.token");
    if !token_path.exists() {
        write_secret_file(&token_path, &token)?;
    }
    Ok(token)
}

fn write_secret_file(path: &Path, content: &str) -> anyhow::Result<()> {
    std::fs::write(path, format!("{content}\n"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = std::fs::Permissions::from_mode(0o600);
        let _ = std::fs::set_permissions(path, perms);
    }
    Ok(())
}

fn load_or_create_node_id(store: &dyn DaemonStore) -> Uuid {
    if let Some(raw) = store.get_kv("node_id")
        && let Ok(parsed) = Uuid::parse_str(raw.trim())
    {
        return parsed;
    }
    let id = Uuid::new_v4();
    let _ = store.set_kv("node_id", &id.to_string());
    id
}

async fn os_shutdown_signal() {
    #[cfg(unix)]
    {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sigterm) => {
                tokio::select! {
                    _ = tokio::signal::ctrl_c() => {
                        tracing::info!("ctrl-c shutdown signal received");
                    }
                    _ = sigterm.recv() => {
                        tracing::info!("SIGTERM shutdown signal received");
                    }
                }
                return;
            }
            Err(err) => {
                tracing::warn!(error = %err, "failed to install SIGTERM handler; falling back to ctrl-c");
            }
        }
    }
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("ctrl-c shutdown signal received");
}

async fn shutdown_signal(daemon_state: Option<Arc<DaemonState>>) {
    match daemon_state {
        Some(ds) => {
            tokio::select! {
                _ = os_shutdown_signal() => {
                    ds.shutdown_tx.send_replace(true);
                }
                _ = ds.wait_for_shutdown() => {
                    tracing::info!("RPC graceful shutdown requested");
                }
            }
        }
        None => {
            os_shutdown_signal().await;
        }
    }
}

fn local_connect_addr(bind: SocketAddr) -> SocketAddr {
    if bind.ip().is_unspecified() {
        let ip = if bind.is_ipv4() {
            std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)
        } else {
            std::net::IpAddr::V6(std::net::Ipv6Addr::LOCALHOST)
        };
        SocketAddr::new(ip, bind.port())
    } else {
        bind
    }
}

async fn serve_router(
    listener: TcpListener,
    router: Router,
    tls: Option<TlsAcceptor>,
    daemon_state: Option<Arc<DaemonState>>,
) -> anyhow::Result<()> {
    if let Some(acceptor) = tls {
        axum::serve(TlsListener::new(listener, acceptor), router)
            .with_graceful_shutdown(shutdown_signal(daemon_state))
            .await?;
    } else {
        axum::serve(listener, router)
            .with_graceful_shutdown(shutdown_signal(daemon_state))
            .await?;
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    let cli = Cli::parse();

    let run_daemon = !cli.client_only;
    let run_client = !cli.daemon_only;

    std::fs::create_dir_all(&cli.data_dir)?;
    let abs_data_dir = std::fs::canonicalize(&cli.data_dir)?;

    let client_tls = match (&cli.tls_cert, &cli.tls_key) {
        (Some(cert), Some(key)) => Some(load_tls_acceptor(cert, key)?),
        _ => None,
    };
    let daemon_tls = match (&cli.daemon_tls_cert, &cli.daemon_tls_key) {
        (Some(cert), Some(key)) => Some(load_tls_acceptor(cert, key)?),
        _ => client_tls.clone(),
    };

    let daemon_state: Option<Arc<DaemonState>> = if run_daemon {
        let mut daemon_builder = DaemonState::new().with_data_root(&abs_data_dir)?;
        let requested_db_url = cli.database_url.clone().or_else(|| {
            std::env::var("DATABASE_URL")
                .ok()
                .filter(|s| !s.trim().is_empty())
        });
        let db_url = match requested_db_url {
            Some(url) if url.starts_with("postgres://") || url.starts_with("postgresql://") => {
                if !cfg!(feature = "postgres") {
                    anyhow::bail!(
                        "PostgreSQL database URL provided, but this binary was built without `--features postgres`"
                    );
                }
                url
            }
            Some(url) => url,
            None => {
                let db_path = abs_data_dir.join("mcsl.db");
                format!("sqlite://{}?mode=rwc", db_path.display())
            }
        };
        let sql_store = Arc::new(SqliteStore::open(&db_url)?);
        let node_id = load_or_create_node_id(sql_store.as_ref());
        daemon_builder.node_id = node_id;
        daemon_builder = daemon_builder.with_store(sql_store).load_persisted_state();
        if cli.no_auth {
            daemon_builder = daemon_builder.with_require_auth(false);
            tracing::warn!("--no-auth enabled; /api/v2 accepts unauthenticated connections");
        } else {
            let root_token =
                load_or_create_root_token(daemon_builder.store.as_ref(), &abs_data_dir)?;
            daemon_builder = daemon_builder.with_root_token(root_token);
        }
        let state = Arc::new(daemon_builder);
        spawn_background_tasks(Arc::clone(&state));
        Some(state)
    } else {
        None
    };

    let client_state: Option<Arc<ClientState>> = if run_client {
        let registry = Arc::new(NodeRegistry::open(abs_data_dir.join("nodes.json"))?);
        let auth = Arc::new(ClientAuth::open(&abs_data_dir, !cli.no_auth)?);
        if let Some((username, password)) = auth.ensure_default_admin()? {
            println!("============================================================");
            println!("  Initial Super-Admin Account Created (first run only)");
            println!("  Username : {username}");
            println!("  Password : {password}");
            println!("============================================================");
        }
        let vault = Arc::new(CredentialVault::open(&abs_data_dir)?);
        let state = Arc::new(ClientState::with_components(registry, auth, vault));

        if let Some(ds) = &daemon_state {
            let scheme = if daemon_tls.is_some() { "wss" } else { "ws" };
            let local_endpoint =
                format!("{scheme}://{}/api/v2", local_connect_addr(cli.daemon_addr));
            let mut local_node = DaemonNode::new(ds.node_id, "local", &local_endpoint);
            // Preserve local node TOFU fingerprint across restarts when endpoint is unchanged.
            if let Some(existing) = state.registry.get(ds.node_id)
                && existing.endpoint_url == local_endpoint
            {
                local_node.tofu_fingerprint = existing.tofu_fingerprint;
            }
            state.registry.upsert(local_node);
            if !cli.no_auth
                && let Some(root_tok) = ds.store.get_kv("root_token")
            {
                let _ = state.vault.set(ds.node_id, &root_tok);
            }
        }
        Some(state)
    } else {
        None
    };

    tracing::info!(
        protocol = mcsl_protocol::PROTOCOL_VERSION,
        daemon = run_daemon,
        client = run_client,
        daemon_addr = %cli.daemon_addr,
        client_addr = %cli.client_addr,
        data_dir = %abs_data_dir.display(),
        auth_enabled = !cli.no_auth,
        client_tls = client_tls.is_some(),
        daemon_tls = daemon_tls.is_some(),
        "starting mcsl"
    );

    match (daemon_state.clone(), client_state) {
        (Some(ds), None) => {
            let listener = TcpListener::bind(cli.daemon_addr).await?;
            tracing::info!(addr = %cli.daemon_addr, "mcsl-daemon listening");
            serve_router(
                listener,
                build_daemon_router(Arc::clone(&ds)),
                daemon_tls,
                Some(ds),
            )
            .await?;
        }
        (None, Some(cs)) => {
            let listener = TcpListener::bind(cli.client_addr).await?;
            tracing::info!(addr = %cli.client_addr, "mcsl-client listening");
            serve_router(listener, build_client_router(cs), client_tls, None).await?;
        }
        (Some(ds), Some(cs)) => {
            let daemon_listener = TcpListener::bind(cli.daemon_addr).await?;
            let client_listener = TcpListener::bind(cli.client_addr).await?;
            tracing::info!(addr = %cli.daemon_addr, "mcsl-daemon listening");
            tracing::info!(addr = %cli.client_addr, "mcsl-client listening");

            let daemon_task = serve_router(
                daemon_listener,
                build_daemon_router(Arc::clone(&ds)),
                daemon_tls,
                Some(Arc::clone(&ds)),
            );
            let client_task = serve_router(
                client_listener,
                build_client_router(cs),
                client_tls,
                Some(ds),
            );
            tokio::try_join!(daemon_task, client_task)?;
        }
        (None, None) => unreachable!("conflicts_with prevents both flags being false"),
    }

    if let Some(ds) = daemon_state {
        ds.auth
            .save_to_store(ds.store.as_ref(), mcsl_daemon::dispatcher::now_ms());
        ds.processes.shutdown_all();
        ds.plugins.shutdown_all();
    }
    Ok(())
}

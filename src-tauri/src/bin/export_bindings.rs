fn main() {
    let output =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/ipc/bindings.ts");

    nixman_lib::specta_builder()
        .export(specta_typescript::Typescript::default(), &output)
        .expect("failed to export TypeScript bindings");

    println!("TypeScript bindings exported to {}", output.display());
}

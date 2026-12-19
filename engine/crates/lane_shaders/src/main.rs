//! Checks the renderer's shaders and translates them for WebGL2, at build time.
//!
//! Each shader is written once, in WGSL for WebGPU (`engine/shaders/*.wgsl`, one vertex and one fragment entry point
//! each). naga checks it and translates it to GLSL ES 3.00 for WebGL2, and both are written to a module the renderer
//! imports (`shaders.js`, with its types in `shaders.d.ts`), named after the file: `lines.wgsl` is `lines`.
//!
//! `npm run build:engine` runs it as `lane_shaders <shader folder> <output folder>`.

use std::fmt::Write as _;
use std::path::Path;
use std::process::ExitCode;
use std::{env, fs};

use naga::back::glsl;
use naga::valid::{Capabilities, ValidationFlags, Validator};

/// A shader in both languages, and the GLSL uniform blocks with the binding each stands for
#[derive(Debug)]
struct Shader {
    name: String,
    wgsl: String,
    vertex: String,
    fragment: String,
    blocks: Vec<(String, u32)>,
    /// the GLSL samplers (a texture and its sampler as one), each bound to texture unit 0: a shader samples one texture
    textures: Vec<String>,
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let [input, output] = args.as_slice() else {
        eprintln!("usage: lane_shaders <shader folder> <output folder>");
        return ExitCode::FAILURE;
    };
    match run(Path::new(input), Path::new(output)) {
        Ok(count) => {
            println!("{count} shaders checked and translated for WebGL2");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

fn run(input: &Path, output: &Path) -> Result<usize, String> {
    let mut paths: Vec<_> = fs::read_dir(input)
        .map_err(|error| format!("{}: {error}", input.display()))?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.extension().is_some_and(|extension| extension == "wgsl"))
        .collect();
    paths.sort();

    let mut shaders = Vec::new();
    for path in &paths {
        let source = fs::read_to_string(path).map_err(|error| format!("{}: {error}", path.display()))?;
        let name = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or_default()
            .to_owned();
        shaders.push(translate(&name, &source, &path.display().to_string())?);
    }

    fs::create_dir_all(output).map_err(|error| format!("{}: {error}", output.display()))?;
    let write = |file: &str, text: String| {
        let path = output.join(file);
        fs::write(&path, text).map_err(|error| format!("{}: {error}", path.display()))
    };
    write("shaders.js", module(&shaders))?;
    write("shaders.d.ts", types(&shaders))?;
    Ok(shaders.len())
}

/// Checks a WGSL shader and translates its two entry points to GLSL ES 3.00
fn translate(name: &str, source: &str, path: &str) -> Result<Shader, String> {
    let module = naga::front::wgsl::parse_str(source).map_err(|error| error.emit_to_string_with_path(source, path))?;
    let info = Validator::new(ValidationFlags::all(), Capabilities::empty())
        .validate(&module)
        .map_err(|error| error.emit_to_string_with_path(source, path))?;

    let options = glsl::Options {
        version: glsl::Version::Embedded {
            version: 300,
            is_webgl: true,
        },
        // the canvas is drawn to directly, so clip space is the same as WebGPU's and needs no flip
        writer_flags: glsl::WriterFlags::empty(),
        ..glsl::Options::default()
    };

    let mut shader = Shader {
        name: name.to_owned(),
        wgsl: source.to_owned(),
        vertex: String::new(),
        fragment: String::new(),
        blocks: Vec::new(),
        textures: Vec::new(),
    };
    for entry in &module.entry_points {
        let pipeline = glsl::PipelineOptions {
            shader_stage: entry.stage,
            entry_point: entry.name.clone(),
            multiview: None,
        };
        let mut glsl = String::new();
        let reflection = glsl::Writer::new(&mut glsl, &module, &info, &options, &pipeline, Default::default())
            .and_then(|mut writer| writer.write())
            .map_err(|error| format!("{path}: {} can't be written as GLSL: {error}", entry.name))?;

        for name in reflection.texture_mapping.keys() {
            if !shader.textures.contains(name) {
                shader.textures.push(name.clone());
            }
        }
        for (handle, block) in reflection.uniforms {
            let binding = module.global_variables[handle]
                .binding
                .as_ref()
                .ok_or_else(|| format!("{path}: a uniform has no binding"))?;
            shader.blocks.push((block, binding.group * 16 + binding.binding));
        }
        match entry.stage {
            naga::ShaderStage::Vertex if shader.vertex.is_empty() => shader.vertex = glsl,
            naga::ShaderStage::Fragment if shader.fragment.is_empty() => shader.fragment = glsl,
            _ => {
                return Err(format!(
                    "{path}: has more than one vertex or fragment entry point, or another kind"
                ));
            }
        }
    }
    if shader.vertex.is_empty() || shader.fragment.is_empty() {
        return Err(format!("{path}: needs a vertex and a fragment entry point"));
    }
    shader.blocks.sort();
    shader.textures.sort();
    Ok(shader)
}

/// A JavaScript string literal
fn quote(text: &str) -> String {
    let mut out = String::from("\"");
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            character if (character as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", character as u32);
            }
            character => out.push(character),
        }
    }
    out.push('"');
    out
}

fn module(shaders: &[Shader]) -> String {
    let mut out =
        String::from("// Generated by lane_shaders (npm run build:engine) from engine/shaders/: don't edit\n");
    for shader in shaders {
        let blocks: Vec<String> = shader
            .blocks
            .iter()
            .map(|(name, binding)| format!("{}: {binding}", quote(name)))
            .collect();
        let _ = writeln!(
            out,
            "export const {} = {{\n  wgsl: {},\n  glsl: {{\n    vertex: {},\n    fragment: {},\n    blocks: {{ {} }},\n    textures: [{}]\n  }}\n}};",
            shader.name,
            quote(&shader.wgsl),
            quote(&shader.vertex),
            quote(&shader.fragment),
            blocks.join(", "),
            shader.textures.iter().map(|t| quote(t)).collect::<Vec<_>>().join(", ")
        );
    }
    out
}

fn types(shaders: &[Shader]) -> String {
    let mut out = String::from(
        "// Generated by lane_shaders (npm run build:engine) from engine/shaders/: don't edit\n\
         /** A shader in WGSL for WebGPU and in GLSL ES 3.00 for WebGL2, with its uniform blocks' bindings */\n\
         export interface Shader {\n  wgsl: string;\n  glsl: { vertex: string; fragment: string; blocks: Record<string, number>; textures: string[] };\n}\n",
    );
    for shader in shaders {
        let _ = writeln!(out, "export declare const {}: Shader;", shader.name);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHADER: &str = "
        struct Draw { color: vec4<f32> }
        @group(0) @binding(1) var<uniform> draw: Draw;
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            return vec4(f32(i), 0.0, 0.0, 1.0);
        }
        @fragment fn fs() -> @location(0) vec4<f32> { return draw.color; }
    ";

    #[test]
    fn translates_both_stages_for_webgl2() {
        let shader = translate("test", SHADER, "test.wgsl").unwrap();
        assert!(shader.vertex.starts_with("#version 300 es"));
        assert!(shader.vertex.contains("gl_VertexID"));
        assert!(shader.fragment.contains("#version 300 es"));
        // the fragment stage's uniform block, bound as the WGSL says
        assert_eq!(shader.blocks.len(), 1);
        assert_eq!(shader.blocks[0].1, 1);
    }

    #[test]
    fn refuses_a_broken_shader() {
        let error = translate(
            "test",
            "@vertex fn vs() -> @builtin(position) vec4<f32> { return 1; }",
            "test.wgsl",
        )
        .unwrap_err();
        assert!(error.contains("test.wgsl"), "{error}");
    }

    #[test]
    fn quotes_text_as_javascript() {
        assert_eq!(quote("a\"b\\c\nd\u{1}"), "\"a\\\"b\\\\c\\nd\\u0001\"");
    }
}

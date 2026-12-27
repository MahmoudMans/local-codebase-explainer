export {
  extractGoAst,
  parseGoModModulePrefix,
  resolveGoImport,
  type GoResolveContext,
} from './goExtractor';
export {
  extractRustAst,
  parseCargoTomlInfo,
  resolveRustImport,
  type CargoTomlInfo,
  type RustResolveContext,
} from './rustExtractor';
export {
  extractJavaAst,
  extractJavaPackageName,
  resolveJavaImport,
  type JavaResolveContext,
} from './javaExtractor';
export {
  extractCppAst,
  resolveCppInclude,
  type CppResolveContext,
} from './cppExtractor';
export {
  buildSqlTableIndex,
  extractSqlDdl,
  resolveSqlForeignKeyEdges,
} from './sqlExtractor';
export {
  buildExtendedResolverContext,
  detectExtendedLanguageFromPath,
  extractExtendedLanguageFile,
  mapExtendedLanguageToWasm,
  resolveExtendedLanguageImports,
  type ExtendedResolverContext,
} from './extendedRegistry';

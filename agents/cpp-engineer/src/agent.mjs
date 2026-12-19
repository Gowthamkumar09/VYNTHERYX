export function auditCppSource(code, file = 'main.cpp') {
  const warnings = [];
  if (/\.hp*$/.test(file) && /using\s+namespace\s+std\s*;/.test(code)) {
    warnings.push('Avoid "using namespace std;" in C++ header files.');
  }
  if (/\.hp*$/.test(file) && !/#pragma\s+once|#ifndef\s+/.test(code)) {
    warnings.push('Header missing #pragma once or include guard.');
  }
  if (/\bdelete\s+/.test(code) && !/unique_ptr|shared_ptr/.test(code)) {
    warnings.push('Prefer RAII containers or smart pointers over manual delete.');
  }
  return { clean: warnings.length === 0, warnings };
}

export async function runAgent(input = {}) {
  return { status: 'completed', audit: auditCppSource(input.code || '#include <iostream>\nint main() { return 0; }', input.file || 'main.cpp') };
}

grammar Formula;

@lexer::members {
	/** Whether a `(` comes next, after any spaces. */
	private isCall(): boolean {
		let i = 1;
		while (this._input.LA(i) === 32 || this._input.LA(i) === 9) i++;
		return this._input.LA(i) === 40;
	}
}

formula: expr+ ;

expr: FUNCNAME '(' args? ')'         # Function
    | op=(ADD|SUB) expr              # UnarySign
    | expr '(' args? ')'             # Call
    | expr PERCENT                   # Percent
    | <assoc=right> expr CARET expr  # Pow
    | expr op=(MUL|DIV) expr         # MulDiv
    | expr op=(ADD|SUB) expr         # AddSub
    | expr AMP expr                  # Concat
    | expr op=(EQ|NEQ|LT|GT|LTE|GTE) expr  # Comparison
    | NUM                            # Number
    | BOOL                           # Boolean
    | STRING                         # Str
    | REFERENCE                      # Reference
    | FUNCNAME                        # Identifier
    | '(' expr ')'                   # Parentheses
    | '{' arrayRow (SEMI arrayRow)* '}'  # ArrayLiteral
    ;

arrayRow: expr (',' expr)* ;
args: expr (',' expr)* ;

SEMI: ';' ;

// The one function with a name that is also a cell. It has to come before
// REFERENCE, which matches the same text.
CELL_NAMED_FUNC: [Ll] [Oo] [Gg] '10' {this.isCall()}? -> type(FUNCNAME) ;

REFERENCE: QUOTED_SHEET_NAME '!' REFRANGE
         | QUOTED_SHEET_NAME '!' REF
         | SHEET_NAME '!' REFRANGE
         | SHEET_NAME '!' REF
         | REFRANGE
         | REF
         ;
// A sheet name is only ever read together with the `!` and the reference after
// it, so the letters allowed here do not change how any other text is read.
// Keep in step with `PlainSheetName` in src/model/core/coordinates.ts.
fragment SHEET_NAME: [\p{L}_][\p{L}\p{M}\p{Nd}_.]* ;
fragment QUOTED_SHEET_NAME: '\'' (~['] | '\'\'')+ '\'' ;
fragment COL: '$'? [A-Za-z] [A-Za-z]? [A-Za-z]? ;
fragment ROW: '$'? [1-9][0-9]* ;
REF: COL ROW ;
// Ranges may omit part of an endpoint to reference whole columns (A:A, A:C),
// whole rows (1:1, 2:5), or open-ended segments (A1:B, B2:B). These are
// resolved to concrete bounded ranges against the sheet's data extent before
// evaluation (see coordinates.resolveRange / formula.expandUnboundedRanges).
REFRANGE: REF ':' REF
        | COL ':' COL
        | ROW ':' ROW
        | REF ':' COL
        | COL ':' REF
        | REF ':' ROW
        | ROW ':' REF
        ;

BOOL: 'TRUE' | 'FALSE' | 'true' | 'false';
STRING: '"' ('""' | ~["])* '"' ;
NUM: [0-9]+('.' [0-9]+)? ([eE] [+-]? [0-9]+)? ;
FUNCNAME: [A-Za-z][A-Za-z0-9_.]* ;
WS : [ \t]+ -> skip ;

MUL: '*' ;
DIV: '/' ;
ADD: '+' ;
SUB: '-' ;
AMP: '&' ;
CARET: '^' ;
PERCENT: '%' ;
EQ: '=' ;
NEQ: '<>' ;
LTE: '<=' ;
GTE: '>=' ;
LT: '<' ;
GT: '>' ;
